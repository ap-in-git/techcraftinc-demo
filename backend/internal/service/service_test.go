package service

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"testing"

	"github.com/google/uuid"
	"gorm.io/gorm"

	"ticketbooking/internal/testsupport"
)

const (
	svcEventID = "10000000-0000-4000-8000-000000000001"
	svcGAID    = "30000000-0000-4000-8000-000000000003"
	svcUserAva = "20000000-0000-4000-8000-000000000001"
)

var svcDB *gorm.DB

func TestMain(m *testing.M) {
	var err error
	svcDB, err = testsupport.OpenTestDBName("ticket_test_service")
	if err != nil {
		log.Fatalf("open service test db: %v (is the podman Postgres container running?)", err)
	}
	if err := testsupport.Reset(svcDB); err != nil {
		log.Fatalf("reset service test db: %v", err)
	}
	code := m.Run()
	os.Exit(code)
}

func resetSvcDB(t *testing.T) {
	t.Helper()
	if err := testsupport.Reset(svcDB); err != nil {
		t.Fatalf("reset db: %v", err)
	}
}

func svcScalar(t *testing.T, query string, args ...any) int64 {
	t.Helper()
	var n int64
	if err := svcDB.Raw(query, args...).Scan(&n).Error; err != nil {
		t.Fatalf("scalar %q: %v", query, err)
	}
	return n
}

func requireInvariant(t *testing.T) {
	t.Helper()
	v, err := testsupport.InvariantViolations(svcDB)
	if err != nil {
		t.Fatalf("invariant query: %v", err)
	}
	if v != 0 {
		t.Fatalf("invariant violations = %d, want 0", v)
	}
}

type paymentFunc func(ctx context.Context, orderID string, amountCents int, token string) ChargeResult

func (f paymentFunc) Charge(ctx context.Context, orderID string, amountCents int, token string) ChargeResult {
	return f(ctx, orderID, amountCents, token)
}

// A hold that expires before the reaper runs is released exactly once, the
// order is expired, the pending payment voided and a stale IN_PROGRESS
// idempotency key completed with a replayable 410.
func TestReaperExpiresHoldsIdempotently(t *testing.T) {
	resetSvcDB(t)

	orderID := uuid.NewString()
	itemID := uuid.NewString()
	paymentID := uuid.NewString()

	mustExec := func(sql string, args ...any) {
		t.Helper()
		if err := svcDB.Exec(sql, args...).Error; err != nil {
			t.Fatalf("exec %q: %v", sql, err)
		}
	}

	// Simulate a crashed request that reserved 2 GA tickets and left the hold.
	mustExec(`INSERT INTO orders (id, user_id, event_id, status, total_cents, expires_at)
	          VALUES (?, ?, ?, 'PENDING_PAYMENT', 2000, now() - interval '1 minute')`,
		orderID, svcUserAva, svcEventID)
	mustExec(`INSERT INTO payments (id, order_id, amount_cents, status, provider)
	          VALUES (?, ?, 2000, 'PENDING', 'simulated')`, paymentID, orderID)
	mustExec(`INSERT INTO order_items (id, order_id, tier_id, qty, unit_price_cents, status, expires_at)
	          VALUES (?, ?, ?, 2, 1000, 'HELD', now() - interval '1 minute')`, itemID, orderID, svcGAID)
	mustExec(`INSERT INTO idempotency_keys (user_id, key, request_hash, status, order_id)
	          VALUES (?, 'expire-key', 'hash', 'IN_PROGRESS', ?)`, svcUserAva, orderID)
	mustExec(`UPDATE ticket_tiers SET remaining = remaining - 2 WHERE id = ?`, svcGAID)

	if got := svcScalar(t, `SELECT remaining FROM ticket_tiers WHERE id = ?`, svcGAID); got != 498 {
		t.Fatalf("pre-reaper remaining = %d, want 498", got)
	}

	svc := New(svcDB)
	expired, err := svc.ExpireHoldsOnce(context.Background())
	if err != nil {
		t.Fatalf("ExpireHoldsOnce: %v", err)
	}
	if expired != 1 {
		t.Fatalf("expired line items = %d, want 1", expired)
	}
	if got := svcScalar(t, `SELECT remaining FROM ticket_tiers WHERE id = ?`, svcGAID); got != 500 {
		t.Fatalf("remaining after reaper = %d, want 500", got)
	}
	if got := svcScalar(t, `SELECT count(*) FROM order_items WHERE id = ? AND status = 'EXPIRED'`, itemID); got != 1 {
		t.Fatalf("item not EXPIRED")
	}
	if got := svcScalar(t, `SELECT count(*) FROM orders WHERE id = ? AND status = 'EXPIRED'`, orderID); got != 1 {
		t.Fatalf("order not EXPIRED")
	}
	if got := svcScalar(t, `SELECT count(*) FROM payments WHERE order_id = ? AND status = 'VOIDED'`, orderID); got != 1 {
		t.Fatalf("payment not VOIDED")
	}
	if got := svcScalar(t, `SELECT count(*) FROM idempotency_keys WHERE user_id = ? AND key = 'expire-key' AND status = 'COMPLETED' AND response_status = 410 AND response_body IS NOT NULL`, svcUserAva); got != 1 {
		t.Fatalf("idempotency key not completed with 410 snapshot")
	}
	if got := svcScalar(t, `SELECT count(*) FROM outbox_events WHERE event_type = 'order.expired' AND aggregate_id = ?`, orderID); got != 1 {
		t.Fatalf("order.expired outbox events = %d, want 1", got)
	}
	requireInvariant(t)

	// Second run must be a no-op: no double increment.
	expired, err = svc.ExpireHoldsOnce(context.Background())
	if err != nil {
		t.Fatalf("second ExpireHoldsOnce: %v", err)
	}
	if expired != 0 {
		t.Fatalf("second run expired line items = %d, want 0", expired)
	}
	if got := svcScalar(t, `SELECT remaining FROM ticket_tiers WHERE id = ?`, svcGAID); got != 500 {
		t.Fatalf("remaining after second reaper run = %d, want 500", got)
	}
	requireInvariant(t)
}

// Payment succeeds outside the transaction, but the hold expires before
// confirm: items expire, inventory is restored once, payment is refunded and
// the idempotency snapshot replays the 410.
func TestHoldExpiryDuringChargeCompensates(t *testing.T) {
	resetSvcDB(t)

	svc := New(svcDB)
	svc.pay = paymentFunc(func(ctx context.Context, orderID string, amountCents int, token string) ChargeResult {
		// Simulate the hold expiring while the payment provider is responding.
		if err := svcDB.Exec(
			`UPDATE order_items SET expires_at = now() - interval '1 second' WHERE order_id = ?`, orderID,
		).Error; err != nil {
			t.Errorf("force expiry: %v", err)
		}
		return ChargeResult{Success: true, ProviderRef: "sim_" + orderID}
	})

	input := CreateBookingInput{
		EventID: svcEventID,
		Items:   []ItemInput{{TierID: svcGAID, Qty: 2}},
	}
	status, body, err := svc.CreateBooking(context.Background(), svcUserAva, "expire-during-charge", input)
	if err != nil {
		t.Fatalf("CreateBooking: %v", err)
	}
	if status != http.StatusGone {
		t.Fatalf("status = %d, want 410 (body=%s)", status, body)
	}
	var env ErrorEnvelope
	if err := json.Unmarshal(body, &env); err != nil {
		t.Fatalf("decode error body: %v", err)
	}
	if env.Error.Code != "HOLD_EXPIRED" {
		t.Fatalf("error code = %q, want HOLD_EXPIRED", env.Error.Code)
	}
	if got := svcScalar(t, `SELECT remaining FROM ticket_tiers WHERE id = ?`, svcGAID); got != 500 {
		t.Fatalf("remaining = %d, want 500", got)
	}
	if got := svcScalar(t, `SELECT count(*) FROM orders WHERE status = 'EXPIRED'`); got != 1 {
		t.Fatalf("EXPIRED orders = %d, want 1", got)
	}
	if got := svcScalar(t, `SELECT count(*) FROM order_items WHERE status = 'EXPIRED'`); got != 1 {
		t.Fatalf("EXPIRED items = %d, want 1", got)
	}
	if got := svcScalar(t, `SELECT count(*) FROM payments WHERE status = 'REFUNDED'`); got != 1 {
		t.Fatalf("REFUNDED payments = %d, want 1", got)
	}
	for _, evt := range []string{"payment.refunded", "order.expired"} {
		if got := svcScalar(t, `SELECT count(*) FROM outbox_events WHERE event_type = ?`, evt); got != 1 {
			t.Fatalf("outbox %s events = %d, want 1", evt, got)
		}
	}
	if got := svcScalar(t, `SELECT count(*) FROM idempotency_keys WHERE user_id = ? AND key = 'expire-during-charge' AND status = 'COMPLETED' AND response_status = 410`, svcUserAva); got != 1 {
		t.Fatalf("idempotency key snapshot not stored as 410")
	}
	requireInvariant(t)

	// Replaying the same key returns the same 410 and does not create a new order.
	status2, body2, err := svc.CreateBooking(context.Background(), svcUserAva, "expire-during-charge", input)
	if err != nil {
		t.Fatalf("replay CreateBooking: %v", err)
	}
	if status2 != http.StatusGone {
		t.Fatalf("replay status = %d, want 410", status2)
	}
	var env2 ErrorEnvelope
	if err := json.Unmarshal(body2, &env2); err != nil || env2.Error.Code != "HOLD_EXPIRED" {
		t.Fatalf("replay body unexpected: %s (err=%v)", body2, err)
	}
	if got := svcScalar(t, `SELECT count(*) FROM orders`); got != 1 {
		t.Fatalf("orders after replay = %d, want 1", got)
	}
	if got := svcScalar(t, `SELECT remaining FROM ticket_tiers WHERE id = ?`, svcGAID); got != 500 {
		t.Fatalf("remaining after replay = %d, want 500", got)
	}
	requireInvariant(t)
}

// Unknown events/users/tiers and malformed input never reach the database and
// never leave partial state behind.
func TestServiceValidationLeavesNoState(t *testing.T) {
	resetSvcDB(t)
	svc := New(svcDB)

	cases := []struct {
		name   string
		userID string
		key    string
		input  CreateBookingInput
		want   int
	}{
		{"invalid event id", svcUserAva, "k1", CreateBookingInput{EventID: "not-a-uuid", Items: []ItemInput{{TierID: svcGAID, Qty: 1}}}, 400},
		{"unknown event", svcUserAva, "k2", CreateBookingInput{EventID: "00000000-0000-4000-8000-000000009999", Items: []ItemInput{{TierID: svcGAID, Qty: 1}}}, 404},
		{"qty over max", svcUserAva, "k3", CreateBookingInput{EventID: svcEventID, Items: []ItemInput{{TierID: svcGAID, Qty: 7}}}, 400},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			status, _, err := svc.CreateBooking(context.Background(), tc.userID, tc.key, tc.input)
			if err != nil {
				t.Fatalf("CreateBooking error: %v", err)
			}
			if status != tc.want {
				t.Fatalf("status = %d, want %d", status, tc.want)
			}
		})
	}

	if got := svcScalar(t, `SELECT count(*) FROM orders`); got != 0 {
		t.Fatalf("orders = %d, want 0", got)
	}
	if got := svcScalar(t, `SELECT count(*) FROM idempotency_keys`); got != 0 {
		t.Fatalf("idempotency keys = %d, want 0", got)
	}
	if got := svcScalar(t, `SELECT remaining FROM ticket_tiers WHERE id = ?`, svcGAID); got != 500 {
		t.Fatalf("remaining = %d, want 500", got)
	}

	if _, err := svc.GetBooking(context.Background(), "bad-id"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("GetBooking bad id err = %v, want ErrNotFound", err)
	}
	if _, err := svc.ListUserBookings(context.Background(), "bad-id"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("ListUserBookings bad id err = %v, want ErrNotFound", err)
	}
	requireInvariant(t)
}
