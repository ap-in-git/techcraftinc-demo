package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/google/uuid"
	"go.uber.org/zap"
	"go.uber.org/zap/zapcore"
	"go.uber.org/zap/zaptest/observer"

	"ticketbooking/internal/testsupport"
)

func waitForLogEntry(t *testing.T, obs *observer.ObservedLogs, msg string, timeout time.Duration) observer.LoggedEntry {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		entries := obs.FilterMessage(msg).All()
		if len(entries) > 0 {
			return entries[len(entries)-1]
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for log message %q; logs: %v", msg, obs.All())
	return observer.LoggedEntry{}
}

func hasField(entry observer.LoggedEntry, key string) bool {
	for _, f := range entry.Context {
		if f.Key == key {
			return true
		}
	}
	return false
}

func TestSimulatedPaymentCharge(t *testing.T) {
	pay := SimulatedPayment{}
	orderID := uuid.NewString()
	wantRef := "sim_" + orderID

	successTokens := []string{"", "ok", "sim_success", "success", "anything"}
	for _, token := range successTokens {
		res := pay.Charge(context.Background(), orderID, 1000, token)
		if !res.Success || res.ProviderRef != wantRef || res.FailureReason != "" {
			t.Fatalf("token %q: unexpected result %+v", token, res)
		}
	}

	failTokens := []string{"fail", "declined", "failure", "FAIL", " declined "}
	for _, token := range failTokens {
		res := pay.Charge(context.Background(), orderID, 1000, token)
		if res.Success || res.ProviderRef != wantRef || res.FailureReason == "" {
			t.Fatalf("token %q: unexpected result %+v", token, res)
		}
	}
}

func TestRollbackErrorString(t *testing.T) {
	e := &rollbackError{outcome: errOutcome(400, "X", "y")}
	if got := e.Error(); got != "business rollback" {
		t.Fatalf("Error() = %q, want %q", got, "business rollback")
	}
}

func TestNormalizeBookingInput(t *testing.T) {
	vipID := "30000000-0000-4000-8000-000000000001"
	gaID := "30000000-0000-4000-8000-000000000003"

	t.Run("valid input is normalized and sorted by tier id", func(t *testing.T) {
		in := CreateBookingInput{
			EventID: " " + svcEventID + " ",
			Items:   []ItemInput{{TierID: gaID, Qty: 1}, {TierID: vipID, Qty: 2}},
		}
		norm, bad := normalizeBookingInput(in)
		if bad != nil {
			t.Fatalf("unexpected error outcome: %+v", bad)
		}
		if norm.EventID != svcEventID || len(norm.Items) != 2 {
			t.Fatalf("unexpected normalized input: %+v", norm)
		}
		if norm.Items[0].TierID != vipID || norm.Items[0].Qty != 2 || norm.Items[1].TierID != gaID {
			t.Fatalf("items not sorted by tier id: %+v", norm.Items)
		}
	})

	tooMany := make([]ItemInput, 21)
	for i := range tooMany {
		tooMany[i] = ItemInput{TierID: fmt.Sprintf("30000000-0000-4000-8000-%012d", i+100), Qty: 1}
	}

	cases := []struct {
		name string
		in   CreateBookingInput
	}{
		{"empty event id", CreateBookingInput{EventID: "", Items: []ItemInput{{TierID: gaID, Qty: 1}}}},
		{"malformed event id", CreateBookingInput{EventID: "not-a-uuid", Items: []ItemInput{{TierID: gaID, Qty: 1}}}},
		{"empty items", CreateBookingInput{EventID: svcEventID}},
		{"too many items", CreateBookingInput{EventID: svcEventID, Items: tooMany}},
		{"missing tier id", CreateBookingInput{EventID: svcEventID, Items: []ItemInput{{TierID: " ", Qty: 1}}}},
		{"malformed tier id", CreateBookingInput{EventID: svcEventID, Items: []ItemInput{{TierID: "nope", Qty: 1}}}},
		{"zero qty", CreateBookingInput{EventID: svcEventID, Items: []ItemInput{{TierID: gaID, Qty: 0}}}},
		{"negative qty", CreateBookingInput{EventID: svcEventID, Items: []ItemInput{{TierID: gaID, Qty: -1}}}},
		{"duplicate tier", CreateBookingInput{EventID: svcEventID, Items: []ItemInput{{TierID: gaID, Qty: 1}, {TierID: gaID, Qty: 2}}}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, bad := normalizeBookingInput(tc.in)
			if bad == nil {
				t.Fatalf("expected validation error")
			}
			if bad.status != http.StatusBadRequest {
				t.Fatalf("status = %d, want 400", bad.status)
			}
			var env ErrorEnvelope
			if err := json.Unmarshal(bad.body, &env); err != nil {
				t.Fatalf("decode error body: %v", err)
			}
			if env.Error.Code != "INVALID_REQUEST" {
				t.Fatalf("error code = %q, want INVALID_REQUEST", env.Error.Code)
			}
		})
	}
}

// RunReaper waits on a ticker, processes an expired hold and logs through
// zap; cancelling the context stops it. Also covers the immediate-return path
// for an already-cancelled context.
func TestRunReaperProcessesAndStops(t *testing.T) {
	resetSvcDB(t)

	orderID := uuid.NewString()
	itemID := uuid.NewString()
	if err := svcDB.Exec(`INSERT INTO orders (id, user_id, event_id, status, total_cents, expires_at)
		VALUES (?, ?, ?, 'PENDING_PAYMENT', 1000, now() - interval '1 minute')`,
		orderID, svcUserAva, svcEventID).Error; err != nil {
		t.Fatalf("insert order: %v", err)
	}
	if err := svcDB.Exec(`INSERT INTO order_items (id, order_id, tier_id, qty, unit_price_cents, status, expires_at)
		VALUES (?, ?, ?, 1, 1000, 'HELD', now() - interval '1 minute')`,
		itemID, orderID, svcGAID).Error; err != nil {
		t.Fatalf("insert item: %v", err)
	}
	var bucketID string
	if err := svcDB.Raw(`SELECT id FROM inventory_buckets WHERE event_id = ? AND tier_id = ? ORDER BY bucket_no LIMIT 1`, svcEventID, svcGAID).Scan(&bucketID).Error; err != nil {
		t.Fatalf("pick bucket: %v", err)
	}
	if err := svcDB.Exec(`INSERT INTO booking_allocations (order_item_id, bucket_id, qty) VALUES (?, ?, 1)`, itemID, bucketID).Error; err != nil {
		t.Fatalf("insert allocation: %v", err)
	}
	if err := svcDB.Exec(`UPDATE inventory_buckets SET remaining = remaining - 1 WHERE id = ?`, bucketID).Error; err != nil {
		t.Fatalf("decrement bucket: %v", err)
	}

	core, obs := observer.New(zapcore.DebugLevel)
	svc := New(svcDB, zap.New(core))
	ctx, cancel := context.WithCancel(context.Background())

	done := make(chan struct{})
	go func() {
		svc.RunReaper(ctx, 10*time.Millisecond)
		close(done)
	}()

	waitForLogEntry(t, obs, "hold reaper started", 3*time.Second)
	entry := waitForLogEntry(t, obs, "hold reaper expired holds", 3*time.Second)
	if !hasField(entry, "line_items") {
		t.Fatalf("expired-holds log missing line_items field: %+v", entry.Context)
	}
	cancel()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatalf("RunReaper did not stop after cancel")
	}
	if len(obs.FilterMessage("hold reaper stopped").All()) == 0 {
		t.Fatalf("expected hold reaper stopped log")
	}

	var remaining int
	if err := svcDB.Raw(`SELECT COALESCE(SUM(remaining), 0) FROM inventory_buckets WHERE event_id = ?`, svcEventID).Scan(&remaining).Error; err != nil {
		t.Fatalf("query remaining: %v", err)
	}
	if remaining != 650 {
		t.Fatalf("remaining = %d, want 650", remaining)
	}

	// Already-cancelled context returns immediately (start/stop logs only).
	immediateCore, immediateObs := observer.New(zapcore.InfoLevel)
	immediateSvc := New(svcDB, zap.New(immediateCore))
	immediateCtx, immediateCancel := context.WithCancel(context.Background())
	immediateCancel()
	immediateSvc.RunReaper(immediateCtx, time.Hour)
	if len(immediateObs.FilterMessage("hold reaper started").All()) != 1 {
		t.Fatalf("expected immediate RunReaper to log start and return")
	}
}

// RunReaper logs an error entry through zap when the database is unavailable.
func TestRunReaperLogsErrors(t *testing.T) {
	db, err := testsupport.OpenTestDBName("ticket_test_service")
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("sql db: %v", err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatalf("close: %v", err)
	}

	core, obs := observer.New(zapcore.DebugLevel)
	svc := New(db, zap.New(core))
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		svc.RunReaper(ctx, 10*time.Millisecond)
		close(done)
	}()

	entry := waitForLogEntry(t, obs, "hold reaper error", 3*time.Second)
	if !hasField(entry, "error") {
		t.Fatalf("reaper error log missing error field: %+v", entry.Context)
	}
	cancel()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatalf("RunReaper did not stop after cancel")
	}
}

// A duplicate request that arrives while the original key is IN_PROGRESS waits
// until pollTimeout and then returns 409 IDEMPOTENCY_IN_PROGRESS. If the caller
// context expires while waiting, the context error is propagated.
func TestCreateBookingIdempotencyInProgress(t *testing.T) {
	resetSvcDB(t)

	input := CreateBookingInput{
		EventID: svcEventID,
		Items:   []ItemInput{{TierID: svcGAID, Qty: 1}},
	}
	norm, bad := normalizeBookingInput(input)
	if bad != nil {
		t.Fatalf("normalize: %+v", bad)
	}
	hash := canonicalRequestHash(norm)
	if err := svcDB.Exec(
		`INSERT INTO idempotency_keys (user_id, key, request_hash, status) VALUES (?, 'inflight-key', ?, 'IN_PROGRESS')`,
		svcUserAva, hash,
	).Error; err != nil {
		t.Fatalf("insert in-progress key: %v", err)
	}

	svc := New(svcDB)
	svc.pollTimeout = 60 * time.Millisecond
	svc.pollInterval = 10 * time.Millisecond
	status, body, err := svc.CreateBooking(context.Background(), svcUserAva, "inflight-key", input)
	if err != nil {
		t.Fatalf("CreateBooking: %v", err)
	}
	if status != http.StatusConflict {
		t.Fatalf("status = %d, want 409 (body=%s)", status, body)
	}
	var env ErrorEnvelope
	if err := json.Unmarshal(body, &env); err != nil || env.Error.Code != "IDEMPOTENCY_IN_PROGRESS" {
		t.Fatalf("unexpected error body: %s (err=%v)", body, err)
	}
	if got := svcScalar(t, `SELECT count(*) FROM orders`); got != 0 {
		t.Fatalf("orders = %d, want 0", got)
	}

	// Caller context expires while waiting on the in-flight key.
	svc2 := New(svcDB)
	svc2.pollTimeout = 2 * time.Second
	svc2.pollInterval = 500 * time.Millisecond
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Millisecond)
	defer cancel()
	_, _, err = svc2.CreateBooking(ctx, svcUserAva, "inflight-key", input)
	if err == nil || !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("err = %v, want context.DeadlineExceeded", err)
	}
}

// With a closed database every read helper and Ping propagate an error, and
// CreateBooking fails before reserving anything.
func TestServiceErrorsOnClosedDB(t *testing.T) {
	db, err := testsupport.OpenTestDBName("ticket_test_service")
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("sql db: %v", err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatalf("close: %v", err)
	}
	svc := New(db)
	ctx := context.Background()

	if _, err := svc.GetEvent(ctx, svcEventID); err == nil {
		t.Fatalf("GetEvent: expected error")
	}
	if _, err := svc.ListEvents(ctx); err == nil {
		t.Fatalf("ListEvents: expected error")
	}
	if _, err := svc.ListUsers(ctx); err == nil {
		t.Fatalf("ListUsers: expected error")
	}
	if _, err := svc.GetBooking(ctx, uuid.NewString()); err == nil {
		t.Fatalf("GetBooking: expected error")
	}
	if _, err := svc.ListUserBookings(ctx, svcUserAva); err == nil {
		t.Fatalf("ListUserBookings: expected error")
	}
	if err := svc.Ping(ctx); err == nil {
		t.Fatalf("Ping: expected error")
	}
	if _, _, err := svc.CreateBooking(ctx, svcUserAva, "closed-db", CreateBookingInput{
		EventID: svcEventID,
		Items:   []ItemInput{{TierID: svcGAID, Qty: 1}},
	}); err == nil {
		t.Fatalf("CreateBooking: expected error")
	}
	if _, _, err := svc.PayBooking(ctx, svcUserAva, uuid.NewString(), PayBookingInput{}); err == nil {
		t.Fatalf("PayBooking: expected error")
	}
}
