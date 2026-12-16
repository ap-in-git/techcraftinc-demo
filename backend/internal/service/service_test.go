package service

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"sync"
	"sync/atomic"
	"testing"
	"time"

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
	var bucketID string
	if err := svcDB.Raw(`SELECT id FROM inventory_buckets WHERE event_id = ? AND tier_id = ? ORDER BY bucket_no LIMIT 1`, svcEventID, svcGAID).Scan(&bucketID).Error; err != nil {
		t.Fatalf("pick bucket: %v", err)
	}
	mustExec(`INSERT INTO booking_allocations (order_item_id, bucket_id, qty) VALUES (?, ?, 2)`, itemID, bucketID)
	mustExec(`UPDATE inventory_buckets SET remaining = remaining - 2 WHERE id = ?`, bucketID)

	if got := svcScalar(t, `SELECT COALESCE(SUM(remaining), 0) FROM inventory_buckets WHERE event_id = ?`, svcEventID); got != 648 {
		t.Fatalf("pre-reaper remaining = %d, want 648", got)
	}

	svc := New(svcDB)
	expired, err := svc.ExpireHoldsOnce(context.Background())
	if err != nil {
		t.Fatalf("ExpireHoldsOnce: %v", err)
	}
	if expired != 1 {
		t.Fatalf("expired line items = %d, want 1", expired)
	}
	if got := svcScalar(t, `SELECT COALESCE(SUM(remaining), 0) FROM inventory_buckets WHERE event_id = ?`, svcEventID); got != 650 {
		t.Fatalf("remaining after reaper = %d, want 650", got)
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
	if got := svcScalar(t, `SELECT COALESCE(SUM(remaining), 0) FROM inventory_buckets WHERE event_id = ?`, svcEventID); got != 650 {
		t.Fatalf("remaining after second reaper run = %d, want 650", got)
	}
	requireInvariant(t)
}

// Payment succeeds outside the transaction, but the hold expires before
// confirm: items expire, inventory is restored once, payment is refunded and
// the payment route returns 410.
func TestHoldExpiryDuringChargeCompensates(t *testing.T) {
	resetSvcDB(t)

	svc := New(svcDB)
	input := CreateBookingInput{
		EventID: svcEventID,
		Items:   []ItemInput{{TierID: svcGAID, Qty: 2}},
	}
	status, body, err := svc.CreateBooking(context.Background(), svcUserAva, "expire-during-charge", input)
	if err != nil {
		t.Fatalf("CreateBooking: %v", err)
	}
	if status != http.StatusCreated {
		t.Fatalf("reserve status = %d, want 201 (body=%s)", status, body)
	}
	var reservation BookingResponse
	if err := json.Unmarshal(body, &reservation); err != nil {
		t.Fatalf("decode reservation: %v", err)
	}

	// Simulate the hold expiring while the payment provider is responding.
	svc.pay = paymentFunc(func(ctx context.Context, orderID string, amountCents int, token string) ChargeResult {
		if err := svcDB.Exec(
			`UPDATE order_items SET expires_at = now() - interval '1 second' WHERE order_id = ?`, orderID,
		).Error; err != nil {
			t.Errorf("force expiry: %v", err)
		}
		return ChargeResult{Success: true, ProviderRef: "sim_" + orderID}
	})

	status, body, err = svc.PayBooking(context.Background(), svcUserAva, reservation.ID, PayBookingInput{})
	if err != nil {
		t.Fatalf("PayBooking: %v", err)
	}
	if status != http.StatusGone {
		t.Fatalf("pay status = %d, want 410 (body=%s)", status, body)
	}
	var env ErrorEnvelope
	if err := json.Unmarshal(body, &env); err != nil {
		t.Fatalf("decode error body: %v", err)
	}
	if env.Error.Code != "HOLD_EXPIRED" {
		t.Fatalf("error code = %q, want HOLD_EXPIRED", env.Error.Code)
	}
	if got := svcScalar(t, `SELECT COALESCE(SUM(remaining), 0) FROM inventory_buckets WHERE event_id = ?`, svcEventID); got != 650 {
		t.Fatalf("remaining = %d, want 650", got)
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
	if got := svcScalar(t, `SELECT count(*) FROM idempotency_keys WHERE user_id = ? AND key = 'expire-during-charge' AND status = 'COMPLETED' AND response_status = 201`, svcUserAva); got != 1 {
		t.Fatalf("creation idempotency snapshot should remain the 201 reservation")
	}
	requireInvariant(t)

	// Creation-key replay returns the original 201 PENDING_PAYMENT reservation.
	status2, body2, err := svc.CreateBooking(context.Background(), svcUserAva, "expire-during-charge", input)
	if err != nil {
		t.Fatalf("replay CreateBooking: %v", err)
	}
	if status2 != http.StatusCreated {
		t.Fatalf("creation replay status = %d, want 201", status2)
	}
	var replay BookingResponse
	if err := json.Unmarshal(body2, &replay); err != nil || replay.ID != reservation.ID || replay.Status != "PENDING_PAYMENT" {
		t.Fatalf("unexpected creation replay: %+v err=%v", replay, err)
	}

	// Paying the now-expired booking returns 410 and does not create anything.
	status3, body3, err := svc.PayBooking(context.Background(), svcUserAva, reservation.ID, PayBookingInput{})
	if err != nil {
		t.Fatalf("replay PayBooking: %v", err)
	}
	if status3 != http.StatusGone {
		t.Fatalf("pay replay status = %d, want 410 (body=%s)", status3, body3)
	}
	if got := svcScalar(t, `SELECT count(*) FROM orders`); got != 1 {
		t.Fatalf("orders after replay = %d, want 1", got)
	}
	if got := svcScalar(t, `SELECT COALESCE(SUM(remaining), 0) FROM inventory_buckets WHERE event_id = ?`, svcEventID); got != 650 {
		t.Fatalf("remaining after replay = %d, want 650", got)
	}
	requireInvariant(t)
}

// The hold reaper expires the reservation while a payment charge is in flight
// and the charge then declines: the payment route must observe the reaper's
// resolution and return 410 (not a 500), with refund/expiry events written once.
func TestReaperRaceDuringChargeDecline(t *testing.T) {
	resetSvcDB(t)

	svc := New(svcDB)
	input := CreateBookingInput{EventID: svcEventID, Items: []ItemInput{{TierID: svcGAID, Qty: 1}}}
	status, body, err := svc.CreateBooking(context.Background(), svcUserAva, "reaper-race-decline", input)
	if err != nil || status != http.StatusCreated {
		t.Fatalf("reserve status=%d err=%v body=%s", status, err, body)
	}
	var reservation BookingResponse
	if err := json.Unmarshal(body, &reservation); err != nil {
		t.Fatalf("decode reservation: %v", err)
	}

	svc.pay = paymentFunc(func(ctx context.Context, orderID string, amountCents int, token string) ChargeResult {
		if err := svcDB.Exec(`UPDATE order_items SET expires_at = now() - interval '1 second' WHERE order_id = ?`, orderID).Error; err != nil {
			t.Fatalf("expire hold: %v", err)
		}
		expired, err := svc.ExpireHoldsOnce(ctx)
		if err != nil || expired != 1 {
			t.Fatalf("reaper expired=%d err=%v, want 1, nil", expired, err)
		}
		return ChargeResult{Success: false, ProviderRef: "sim_" + orderID, FailureReason: "Simulated card decline"}
	})

	status, body, err = svc.PayBooking(context.Background(), svcUserAva, reservation.ID, PayBookingInput{PaymentToken: "fail"})
	if err != nil {
		t.Fatalf("PayBooking returned error: %v", err)
	}
	if status != http.StatusGone {
		t.Fatalf("status = %d, want 410 (body=%s)", status, body)
	}
	var env ErrorEnvelope
	if err := json.Unmarshal(body, &env); err != nil || env.Error.Code != "HOLD_EXPIRED" {
		t.Fatalf("unexpected error body: %s (err=%v)", body, err)
	}
	if got := svcScalar(t, `SELECT count(*) FROM orders WHERE id = ? AND status = 'EXPIRED'`, reservation.ID); got != 1 {
		t.Fatalf("order not EXPIRED")
	}
	if got := svcScalar(t, `SELECT count(*) FROM payments WHERE order_id = ? AND status = 'REFUNDED'`, reservation.ID); got != 1 {
		t.Fatalf("payment not REFUNDED")
	}
	for _, tc := range []struct {
		eventType string
		want      int64
	}{
		{"payment.refunded", 1},
		{"order.expired", 1},
		{"order.payment_failed", 0},
	} {
		if got := svcScalar(t, `SELECT count(*) FROM outbox_events WHERE event_type = ? AND aggregate_id = ?`, tc.eventType, reservation.ID); got != tc.want {
			t.Fatalf("outbox %s = %d, want %d", tc.eventType, got, tc.want)
		}
	}
	if got := svcScalar(t, `SELECT COALESCE(SUM(remaining), 0) FROM inventory_buckets WHERE event_id = ?`, svcEventID); got != 650 {
		t.Fatalf("remaining = %d, want 650", got)
	}
	requireInvariant(t)
}

// The hold reaper expires and refunds the reservation while a charge is in
// flight and the charge then succeeds: compensation must not duplicate the
// reaper's payment.refunded / order.expired outbox events.
func TestReaperRaceDuringChargeSuccess(t *testing.T) {
	resetSvcDB(t)

	svc := New(svcDB)
	input := CreateBookingInput{EventID: svcEventID, Items: []ItemInput{{TierID: svcGAID, Qty: 1}}}
	status, body, err := svc.CreateBooking(context.Background(), svcUserAva, "reaper-race-success", input)
	if err != nil || status != http.StatusCreated {
		t.Fatalf("reserve status=%d err=%v body=%s", status, err, body)
	}
	var reservation BookingResponse
	if err := json.Unmarshal(body, &reservation); err != nil {
		t.Fatalf("decode reservation: %v", err)
	}

	svc.pay = paymentFunc(func(ctx context.Context, orderID string, amountCents int, token string) ChargeResult {
		if err := svcDB.Exec(`UPDATE order_items SET expires_at = now() - interval '1 second' WHERE order_id = ?`, orderID).Error; err != nil {
			t.Fatalf("expire hold: %v", err)
		}
		expired, err := svc.ExpireHoldsOnce(ctx)
		if err != nil || expired != 1 {
			t.Fatalf("reaper expired=%d err=%v, want 1, nil", expired, err)
		}
		return ChargeResult{Success: true, ProviderRef: "sim_" + orderID}
	})

	status, body, err = svc.PayBooking(context.Background(), svcUserAva, reservation.ID, PayBookingInput{})
	if err != nil {
		t.Fatalf("PayBooking returned error: %v", err)
	}
	if status != http.StatusGone {
		t.Fatalf("status = %d, want 410 (body=%s)", status, body)
	}
	for _, tc := range []struct {
		eventType string
		want      int64
	}{
		{"payment.refunded", 1},
		{"order.expired", 1},
		{"order.paid", 0},
	} {
		if got := svcScalar(t, `SELECT count(*) FROM outbox_events WHERE event_type = ? AND aggregate_id = ?`, tc.eventType, reservation.ID); got != tc.want {
			t.Fatalf("outbox %s = %d, want %d", tc.eventType, got, tc.want)
		}
	}
	if got := svcScalar(t, `SELECT COALESCE(SUM(remaining), 0) FROM inventory_buckets WHERE event_id = ?`, svcEventID); got != 650 {
		t.Fatalf("remaining = %d, want 650", got)
	}
	requireInvariant(t)
}

// A hold that elapsed before the payment route was called is released without
// charging: payment VOIDED, order EXPIRED, items EXPIRED, 410.
func TestPayBookingAfterHoldExpired(t *testing.T) {
	resetSvcDB(t)

	svc := New(svcDB)
	var chargeCalls atomic.Int32
	svc.pay = paymentFunc(func(ctx context.Context, orderID string, amountCents int, token string) ChargeResult {
		chargeCalls.Add(1)
		return ChargeResult{Success: true, ProviderRef: "sim_" + orderID}
	})

	input := CreateBookingInput{EventID: svcEventID, Items: []ItemInput{{TierID: svcGAID, Qty: 2}}}
	status, body, err := svc.CreateBooking(context.Background(), svcUserAva, "expired-before-pay", input)
	if err != nil || status != http.StatusCreated {
		t.Fatalf("reserve status=%d err=%v body=%s", status, err, body)
	}
	var reservation BookingResponse
	if err := json.Unmarshal(body, &reservation); err != nil {
		t.Fatalf("decode reservation: %v", err)
	}
	if err := svcDB.Exec(`UPDATE order_items SET expires_at = now() - interval '1 second' WHERE order_id = ?`, reservation.ID).Error; err != nil {
		t.Fatalf("expire hold: %v", err)
	}

	status, body, err = svc.PayBooking(context.Background(), svcUserAva, reservation.ID, PayBookingInput{})
	if err != nil {
		t.Fatalf("PayBooking: %v", err)
	}
	if status != http.StatusGone {
		t.Fatalf("status = %d, want 410 (body=%s)", status, body)
	}
	if got := chargeCalls.Load(); got != 0 {
		t.Fatalf("charge called %d times for expired hold, want 0", got)
	}
	if got := svcScalar(t, `SELECT count(*) FROM payments WHERE status = 'VOIDED'`); got != 1 {
		t.Fatalf("VOIDED payments = %d, want 1", got)
	}
	if got := svcScalar(t, `SELECT count(*) FROM orders WHERE status = 'EXPIRED'`); got != 1 {
		t.Fatalf("EXPIRED orders = %d, want 1", got)
	}
	if got := svcScalar(t, `SELECT count(*) FROM order_items WHERE status = 'EXPIRED'`); got != 1 {
		t.Fatalf("EXPIRED items = %d, want 1", got)
	}
	if got := svcScalar(t, `SELECT count(*) FROM outbox_events WHERE event_type = 'order.expired'`); got != 1 {
		t.Fatalf("order.expired events = %d, want 1", got)
	}
	if got := svcScalar(t, `SELECT COALESCE(SUM(remaining), 0) FROM inventory_buckets WHERE event_id = ?`, svcEventID); got != 650 {
		t.Fatalf("remaining = %d, want 650", got)
	}
	requireInvariant(t)
}

// Concurrent payment attempts for the same booking are serialized by the
// payment claim: exactly one provider charge happens and every caller sees the
// same final outcome (200 PAID or 402 PAYMENT_FAILED).
func TestConcurrentPaymentsSingleCharge(t *testing.T) {
	resetSvcDB(t)

	svc := New(svcDB)
	var chargeCalls atomic.Int32
	svc.pay = paymentFunc(func(ctx context.Context, orderID string, amountCents int, token string) ChargeResult {
		chargeCalls.Add(1)
		time.Sleep(25 * time.Millisecond) // widen the race window
		if token == "fail" {
			return ChargeResult{Success: false, ProviderRef: "sim_" + orderID, FailureReason: "Simulated card decline"}
		}
		return ChargeResult{Success: true, ProviderRef: "sim_" + orderID}
	})

	status, body, err := svc.CreateBooking(context.Background(), svcUserAva, "concurrent-pay", CreateBookingInput{
		EventID: svcEventID,
		Items:   []ItemInput{{TierID: svcGAID, Qty: 1}},
	})
	if err != nil || status != http.StatusCreated {
		t.Fatalf("reserve status=%d err=%v body=%s", status, err, body)
	}
	var reservation BookingResponse
	if err := json.Unmarshal(body, &reservation); err != nil {
		t.Fatalf("decode reservation: %v", err)
	}

	tokens := []string{"ok", "fail", "ok", "fail", "ok", "fail"}
	type result struct {
		status int
		body   []byte
		err    error
	}
	results := make([]result, len(tokens))
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i, tok := range tokens {
		wg.Add(1)
		go func(i int, tok string) {
			defer wg.Done()
			<-start
			st, b, err := svc.PayBooking(context.Background(), svcUserAva, reservation.ID, PayBookingInput{PaymentToken: tok})
			results[i] = result{st, b, err}
		}(i, tok)
	}
	close(start)
	wg.Wait()

	if got := chargeCalls.Load(); got != 1 {
		t.Fatalf("provider charge called %d times, want exactly 1", got)
	}
	orderStatus := ""
	if err := svcDB.Raw(`SELECT status FROM orders WHERE id = ?`, reservation.ID).Scan(&orderStatus).Error; err != nil {
		t.Fatalf("order status: %v", err)
	}
	for i, r := range results {
		if r.err != nil {
			t.Fatalf("payment %d error: %v", i, r.err)
		}
		switch orderStatus {
		case "PAID":
			if r.status != http.StatusOK {
				t.Fatalf("payment %d status = %d, want 200 (body=%s)", i, r.status, r.body)
			}
			var b BookingResponse
			if err := json.Unmarshal(r.body, &b); err != nil || b.ID != reservation.ID || b.Status != "PAID" {
				t.Fatalf("payment %d unexpected body: %s (err=%v)", i, r.body, err)
			}
		case "PAYMENT_FAILED":
			if r.status != http.StatusPaymentRequired {
				t.Fatalf("payment %d status = %d, want 402 (body=%s)", i, r.status, r.body)
			}
		default:
			t.Fatalf("unexpected final order status %q", orderStatus)
		}
	}

	switch orderStatus {
	case "PAID":
		if got := svcScalar(t, `SELECT count(*) FROM payments WHERE status = 'SUCCEEDED'`); got != 1 {
			t.Fatalf("SUCCEEDED payments = %d, want 1", got)
		}
		if got := svcScalar(t, `SELECT count(*) FROM order_items WHERE status = 'CONFIRMED'`); got != 1 {
			t.Fatalf("CONFIRMED items = %d, want 1", got)
		}
		if got := svcScalar(t, `SELECT count(*) FROM outbox_events WHERE event_type = 'order.paid'`); got != 1 {
			t.Fatalf("order.paid events = %d, want 1", got)
		}
		if got := svcScalar(t, `SELECT count(*) FROM outbox_events WHERE event_type = 'order.payment_failed'`); got != 0 {
			t.Fatalf("order.payment_failed events = %d, want 0", got)
		}
		if got := svcScalar(t, `SELECT COALESCE(SUM(remaining), 0) FROM inventory_buckets WHERE event_id = ?`, svcEventID); got != 649 {
			t.Fatalf("remaining = %d, want 649", got)
		}
	case "PAYMENT_FAILED":
		if got := svcScalar(t, `SELECT count(*) FROM payments WHERE status = 'FAILED'`); got != 1 {
			t.Fatalf("FAILED payments = %d, want 1", got)
		}
		if got := svcScalar(t, `SELECT count(*) FROM order_items WHERE status = 'RELEASED'`); got != 1 {
			t.Fatalf("RELEASED items = %d, want 1", got)
		}
		if got := svcScalar(t, `SELECT count(*) FROM outbox_events WHERE event_type = 'order.payment_failed'`); got != 1 {
			t.Fatalf("order.payment_failed events = %d, want 1", got)
		}
		if got := svcScalar(t, `SELECT count(*) FROM outbox_events WHERE event_type = 'order.paid'`); got != 0 {
			t.Fatalf("order.paid events = %d, want 0", got)
		}
		if got := svcScalar(t, `SELECT COALESCE(SUM(remaining), 0) FROM inventory_buckets WHERE event_id = ?`, svcEventID); got != 650 {
			t.Fatalf("remaining = %d, want 650", got)
		}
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
	if got := svcScalar(t, `SELECT COALESCE(SUM(remaining), 0) FROM inventory_buckets WHERE event_id = ?`, svcEventID); got != 650 {
		t.Fatalf("remaining = %d, want 650", got)
	}

	if _, err := svc.GetBooking(context.Background(), "bad-id"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("GetBooking bad id err = %v, want ErrNotFound", err)
	}
	if _, err := svc.ListUserBookings(context.Background(), "bad-id"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("ListUserBookings bad id err = %v, want ErrNotFound", err)
	}
	requireInvariant(t)
}

// Expired idempotency keys are ignored by lookups and replaced on reuse; the
// purge helper removes expired rows to bound table growth.
func TestIdempotencyTTLEnforcedAndPurged(t *testing.T) {
	resetSvcDB(t)
	svc := New(svcDB)
	input := CreateBookingInput{EventID: svcEventID, Items: []ItemInput{{TierID: svcGAID, Qty: 1}}}

	status, body, err := svc.CreateBooking(context.Background(), svcUserAva, "ttl-key", input)
	if err != nil || status != http.StatusCreated {
		t.Fatalf("first reserve: status=%d err=%v body=%s", status, err, body)
	}
	var first BookingResponse
	if err := json.Unmarshal(body, &first); err != nil {
		t.Fatalf("decode first: %v", err)
	}

	if err := svcDB.Exec(
		`UPDATE idempotency_keys SET expires_at = now() - interval '1 second' WHERE user_id = ? AND key = 'ttl-key'`,
		svcUserAva,
	).Error; err != nil {
		t.Fatalf("expire idempotency key: %v", err)
	}

	// Reusing the expired key must create a fresh reservation, not replay.
	status, body, err = svc.CreateBooking(context.Background(), svcUserAva, "ttl-key", input)
	if err != nil || status != http.StatusCreated {
		t.Fatalf("reserve after expiry: status=%d err=%v body=%s", status, err, body)
	}
	var second BookingResponse
	if err := json.Unmarshal(body, &second); err != nil {
		t.Fatalf("decode second: %v", err)
	}
	if second.ID == first.ID {
		t.Fatalf("expired idempotency key replayed old booking %s", first.ID)
	}
	if got := svcScalar(t, `SELECT count(*) FROM orders`); got != 2 {
		t.Fatalf("orders = %d, want 2", got)
	}

	if err := svcDB.Exec(
		`UPDATE idempotency_keys SET expires_at = now() - interval '1 second' WHERE user_id = ? AND key = 'ttl-key'`,
		svcUserAva,
	).Error; err != nil {
		t.Fatalf("expire idempotency key again: %v", err)
	}
	purged, err := svc.PurgeExpiredIdempotencyKeys(context.Background())
	if err != nil {
		t.Fatalf("PurgeExpiredIdempotencyKeys: %v", err)
	}
	if purged != 1 {
		t.Fatalf("purged = %d, want 1", purged)
	}
	if got := svcScalar(t, `SELECT count(*) FROM idempotency_keys`); got != 0 {
		t.Fatalf("idempotency_keys after purge = %d, want 0", got)
	}
	requireInvariant(t)
}

// A payment left PROCESSING by a crashed process can be reclaimed once its
// lease expires, and the retry completes normally.
func TestStaleProcessingPaymentReclaimed(t *testing.T) {
	resetSvcDB(t)
	svc := New(svcDB)
	input := CreateBookingInput{EventID: svcEventID, Items: []ItemInput{{TierID: svcGAID, Qty: 1}}}
	status, body, err := svc.CreateBooking(context.Background(), svcUserAva, "stale-pay", input)
	if err != nil || status != http.StatusCreated {
		t.Fatalf("reserve: status=%d err=%v body=%s", status, err, body)
	}
	var res BookingResponse
	if err := json.Unmarshal(body, &res); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if err := svcDB.Exec(
		`UPDATE payments SET status = 'PROCESSING', processing_lease_until = now() - interval '1 second' WHERE order_id = ?`,
		res.ID,
	).Error; err != nil {
		t.Fatalf("simulate crashed claim: %v", err)
	}
	var chargeCalls atomic.Int32
	svc.pay = paymentFunc(func(ctx context.Context, orderID string, amountCents int, token string) ChargeResult {
		chargeCalls.Add(1)
		return ChargeResult{Success: true, ProviderRef: "sim_" + orderID}
	})
	status, body, err = svc.PayBooking(context.Background(), svcUserAva, res.ID, PayBookingInput{})
	if err != nil || status != http.StatusOK {
		t.Fatalf("PayBooking: status=%d err=%v body=%s", status, err, body)
	}
	if got := chargeCalls.Load(); got != 1 {
		t.Fatalf("charge calls = %d, want 1", got)
	}
	if got := svcScalar(t, `SELECT count(*) FROM orders WHERE id = ? AND status = 'PAID'`, res.ID); got != 1 {
		t.Fatalf("order not PAID")
	}
	if got := svcScalar(t, `SELECT count(*) FROM payments WHERE order_id = ? AND status = 'SUCCEEDED' AND processing_lease_until IS NULL`, res.ID); got != 1 {
		t.Fatalf("payment not SUCCEEDED or lease not cleared")
	}
	requireInvariant(t)
}

// A PROCESSING payment whose lease is still active must not be reclaimed by a
// concurrent payment attempt.
func TestActiveProcessingPaymentNotReclaimed(t *testing.T) {
	resetSvcDB(t)
	svc := New(svcDB)
	svc.pollTimeout = 80 * time.Millisecond
	svc.pollInterval = 10 * time.Millisecond
	input := CreateBookingInput{EventID: svcEventID, Items: []ItemInput{{TierID: svcGAID, Qty: 1}}}
	status, body, err := svc.CreateBooking(context.Background(), svcUserAva, "active-lease", input)
	if err != nil || status != http.StatusCreated {
		t.Fatalf("reserve: status=%d err=%v body=%s", status, err, body)
	}
	var res BookingResponse
	if err := json.Unmarshal(body, &res); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if err := svcDB.Exec(
		`UPDATE payments SET status = 'PROCESSING', processing_lease_until = now() + interval '1 minute' WHERE order_id = ?`,
		res.ID,
	).Error; err != nil {
		t.Fatalf("simulate active claim: %v", err)
	}
	var chargeCalls atomic.Int32
	svc.pay = paymentFunc(func(ctx context.Context, orderID string, amountCents int, token string) ChargeResult {
		chargeCalls.Add(1)
		return ChargeResult{Success: true, ProviderRef: "sim_" + orderID}
	})
	status, body, err = svc.PayBooking(context.Background(), svcUserAva, res.ID, PayBookingInput{})
	if err != nil {
		t.Fatalf("PayBooking error: %v", err)
	}
	if status != http.StatusConflict {
		t.Fatalf("status = %d, want 409 (body=%s)", status, body)
	}
	var env ErrorEnvelope
	if err := json.Unmarshal(body, &env); err != nil || env.Error.Code != "PAYMENT_IN_PROGRESS" {
		t.Fatalf("unexpected body: %s err=%v", body, err)
	}
	if got := chargeCalls.Load(); got != 0 {
		t.Fatalf("charge calls = %d, want 0", got)
	}
	if got := svcScalar(t, `SELECT count(*) FROM payments WHERE order_id = ? AND status = 'PROCESSING'`, res.ID); got != 1 {
		t.Fatalf("active payment should remain PROCESSING")
	}
}

// A stale PROCESSING claim on an already-expired hold is reclaimed, found
// expired, and released: payment REFUNDED, order EXPIRED, both outbox events.
func TestStaleProcessingExpiredHoldRefunded(t *testing.T) {
	resetSvcDB(t)
	svc := New(svcDB)
	input := CreateBookingInput{EventID: svcEventID, Items: []ItemInput{{TierID: svcGAID, Qty: 1}}}
	status, body, err := svc.CreateBooking(context.Background(), svcUserAva, "stale-expired", input)
	if err != nil || status != http.StatusCreated {
		t.Fatalf("reserve: status=%d err=%v body=%s", status, err, body)
	}
	var res BookingResponse
	if err := json.Unmarshal(body, &res); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if err := svcDB.Exec(`UPDATE order_items SET expires_at = now() - interval '1 second' WHERE order_id = ?`, res.ID).Error; err != nil {
		t.Fatalf("expire hold: %v", err)
	}
	if err := svcDB.Exec(
		`UPDATE payments SET status = 'PROCESSING', processing_lease_until = now() - interval '1 second' WHERE order_id = ?`,
		res.ID,
	).Error; err != nil {
		t.Fatalf("simulate crashed claim: %v", err)
	}
	var chargeCalls atomic.Int32
	svc.pay = paymentFunc(func(ctx context.Context, orderID string, amountCents int, token string) ChargeResult {
		chargeCalls.Add(1)
		return ChargeResult{Success: true, ProviderRef: "sim_" + orderID}
	})
	status, body, err = svc.PayBooking(context.Background(), svcUserAva, res.ID, PayBookingInput{})
	if err != nil {
		t.Fatalf("PayBooking error: %v", err)
	}
	if status != http.StatusGone {
		t.Fatalf("status = %d, want 410 (body=%s)", status, body)
	}
	if got := chargeCalls.Load(); got != 0 {
		t.Fatalf("charge calls = %d, want 0", got)
	}
	if got := svcScalar(t, `SELECT count(*) FROM orders WHERE id = ? AND status = 'EXPIRED'`, res.ID); got != 1 {
		t.Fatalf("order not EXPIRED")
	}
	if got := svcScalar(t, `SELECT count(*) FROM payments WHERE order_id = ? AND status = 'REFUNDED' AND processing_lease_until IS NULL`, res.ID); got != 1 {
		t.Fatalf("payment not REFUNDED or lease not cleared")
	}
	for _, tc := range []struct {
		eventType string
		want      int64
	}{
		{"payment.refunded", 1},
		{"order.expired", 1},
	} {
		if got := svcScalar(t, `SELECT count(*) FROM outbox_events WHERE event_type = ? AND aggregate_id = ?`, tc.eventType, res.ID); got != tc.want {
			t.Fatalf("outbox %s = %d, want %d", tc.eventType, got, tc.want)
		}
	}
	if got := svcScalar(t, `SELECT COALESCE(SUM(remaining), 0) FROM inventory_buckets WHERE event_id = ?`, svcEventID); got != 650 {
		t.Fatalf("remaining = %d, want 650", got)
	}
	requireInvariant(t)
}

// The outbox worker marks ready events processed, skips future/not-yet-ready
// events, and purges processed rows past retention.
func TestProcessOutboxDispatchesAndPurges(t *testing.T) {
	resetSvcDB(t)
	orderID := uuid.NewString()
	if err := svcDB.Exec(
		`INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload, available_at)
		 VALUES
		   ('order', ?, 'order.paid', '{}'::jsonb, now()),
		   ('payment', ?, 'payment.refunded', '{}'::jsonb, now()),
		   ('order', ?, 'order.expired', '{}'::jsonb, now() + interval '1 hour')`,
		orderID, orderID, orderID,
	).Error; err != nil {
		t.Fatalf("insert outbox events: %v", err)
	}
	if err := svcDB.Exec(
		`INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload, processed_at)
		 VALUES ('order', ?, 'order.paid', '{}'::jsonb, now() - interval '8 days')`,
		uuid.NewString(),
	).Error; err != nil {
		t.Fatalf("insert old processed event: %v", err)
	}

	svc := New(svcDB)
	n, err := svc.ProcessOutboxOnce(context.Background())
	if err != nil {
		t.Fatalf("ProcessOutboxOnce: %v", err)
	}
	if n != 2 {
		t.Fatalf("processed = %d, want 2", n)
	}
	if got := svcScalar(t, `SELECT count(*) FROM outbox_events WHERE processed_at IS NOT NULL AND attempts = 1`); got != 2 {
		t.Fatalf("processed rows = %d, want 2", got)
	}
	if got := svcScalar(t, `SELECT count(*) FROM outbox_events WHERE event_type = 'order.expired' AND processed_at IS NULL`); got != 1 {
		t.Fatalf("future outbox event should remain unprocessed")
	}
	if got := svcScalar(t, `SELECT count(*) FROM outbox_events`); got != 3 {
		t.Fatalf("total outbox rows = %d, want 3 (old processed purged)", got)
	}

	n, err = svc.ProcessOutboxOnce(context.Background())
	if err != nil {
		t.Fatalf("second ProcessOutboxOnce: %v", err)
	}
	if n != 0 {
		t.Fatalf("second processed = %d, want 0", n)
	}
}
