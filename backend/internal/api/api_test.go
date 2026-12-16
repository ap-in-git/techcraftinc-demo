package api_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"go.uber.org/zap"
	"go.uber.org/zap/zapcore"
	"go.uber.org/zap/zaptest/observer"
	"gorm.io/gorm"

	"ticketbooking/internal/api"
	"ticketbooking/internal/service"
	"ticketbooking/internal/testsupport"
)

const (
	eventID        = "10000000-0000-4000-8000-000000000001"
	vipTierID      = "30000000-0000-4000-8000-000000000001"
	frontRowTierID = "30000000-0000-4000-8000-000000000002"
	gaTierID       = "30000000-0000-4000-8000-000000000003"
	userAva        = "20000000-0000-4000-8000-000000000001"
	userKenji      = "20000000-0000-4000-8000-000000000002"
	userZanele     = "20000000-0000-4000-8000-000000000003"
)

var (
	testDB *gorm.DB
	ts     *httptest.Server
	client *http.Client
)

func TestMain(m *testing.M) {
	gin.SetMode(gin.TestMode)
	var err error
	testDB, err = testsupport.OpenTestDBName("ticket_test_api")
	if err != nil {
		log.Fatalf("open test db: %v (is the podman Postgres container running?)", err)
	}
	if err := testsupport.Reset(testDB); err != nil {
		log.Fatalf("reset test db: %v", err)
	}
	svc := service.New(testDB)
	ts = httptest.NewServer(api.NewRouter(svc))
	client = &http.Client{
		Timeout: 15 * time.Second,
		Transport: &http.Transport{
			MaxIdleConns:        100,
			MaxIdleConnsPerHost: 100,
		},
	}
	code := m.Run()
	ts.Close()
	os.Exit(code)
}

type item struct {
	TierID string `json:"tierId"`
	Qty    int    `json:"qty"`
}

func bookingBody(event string, items ...item) map[string]any {
	return map[string]any{
		"eventId": event,
		"items":   items,
	}
}

func paymentBody(token string) map[string]any {
	if token == "" {
		return map[string]any{}
	}
	return map[string]any{"paymentToken": token}
}

// payBooking calls POST /api/bookings/:id/payment and returns status + body.
func payBooking(t *testing.T, userID, bookingID, token string) (int, []byte) {
	t.Helper()
	return do(t, http.MethodPost, "/api/bookings/"+bookingID+"/payment", userID, "", paymentBody(token))
}

func doRaw(method, path, userID, idemKey string, body any) (int, []byte, error) {
	return doRawURL(ts.URL, method, path, userID, idemKey, body)
}

func doRawURL(baseURL, method, path, userID, idemKey string, body any) (int, []byte, error) {
	var rdr io.Reader
	switch b := body.(type) {
	case nil:
	case string:
		rdr = bytes.NewReader([]byte(b))
	case []byte:
		rdr = bytes.NewReader(b)
	default:
		jb, err := json.Marshal(b)
		if err != nil {
			return 0, nil, err
		}
		rdr = bytes.NewReader(jb)
	}
	req, err := http.NewRequest(method, baseURL+path, rdr)
	if err != nil {
		return 0, nil, err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if userID != "" {
		req.Header.Set("X-User-Id", userID)
	}
	if idemKey != "" {
		req.Header.Set("Idempotency-Key", idemKey)
	}
	resp, err := client.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, data, nil
}

func do(t *testing.T, method, path, userID, idemKey string, body any) (int, []byte) {
	t.Helper()
	status, data, err := doRaw(method, path, userID, idemKey, body)
	if err != nil {
		t.Fatalf("%s %s: %v", method, path, err)
	}
	return status, data
}

func resetDB(t *testing.T) {
	t.Helper()
	if err := testsupport.Reset(testDB); err != nil {
		t.Fatalf("reset db: %v", err)
	}
}

func errCode(t *testing.T, body []byte) string {
	t.Helper()
	var env service.ErrorEnvelope
	if err := json.Unmarshal(body, &env); err != nil {
		t.Fatalf("decode error envelope %q: %v", string(body), err)
	}
	return env.Error.Code
}

func scalarInt(t *testing.T, query string, args ...any) int64 {
	t.Helper()
	var n int64
	if err := testDB.Raw(query, args...).Scan(&n).Error; err != nil {
		t.Fatalf("scalar query %q: %v", query, err)
	}
	return n
}

func remaining(t *testing.T) int {
	t.Helper()
	return int(scalarInt(t, `SELECT COALESCE(SUM(remaining), 0)::bigint FROM inventory_buckets WHERE event_id = ?`, eventID))
}

func tierRemaining(t *testing.T, tierID string) int {
	t.Helper()
	return int(scalarInt(t, `SELECT COALESCE(SUM(remaining), 0)::bigint FROM inventory_buckets WHERE event_id = ? AND tier_id = ?`, eventID, tierID))
}

func assertInvariant(t *testing.T) {
	t.Helper()
	var violations int
	if err := testDB.Raw(`SELECT count(*) FROM event_invariant_violations`).Scan(&violations).Error; err != nil {
		t.Fatalf("invariant query: %v", err)
	}
	if violations != 0 {
		t.Fatalf("expected 0 event invariant violations, got %d", violations)
	}
}

func TestHealthAndCatalog(t *testing.T) {
	resetDB(t)

	status, body := do(t, http.MethodGet, "/healthz", "", "", nil)
	if status != http.StatusOK {
		t.Fatalf("healthz status = %d body=%s", status, body)
	}

	status, body = do(t, http.MethodGet, "/api/events/"+eventID, "", "", nil)
	if status != http.StatusOK {
		t.Fatalf("get event status = %d body=%s", status, body)
	}
	var ev service.EventView
	if err := json.Unmarshal(body, &ev); err != nil {
		t.Fatalf("decode event: %v", err)
	}
	if ev.Name != "Midnight Sky Tour — Live in Concert" || ev.Currency != "USD" {
		t.Fatalf("unexpected event: %+v", ev)
	}
	if ev.Capacity != 650 || ev.Remaining != 650 || ev.SoldOut {
		t.Fatalf("event inventory = capacity %d remaining %d soldOut %v, want 650/650/false",
			ev.Capacity, ev.Remaining, ev.SoldOut)
	}
	if len(ev.Tiers) != 3 {
		t.Fatalf("expected 3 tiers, got %d", len(ev.Tiers))
	}
	type tierWant struct {
		price, capacity, remaining int
	}
	wantTiers := map[string]tierWant{
		"VIP":       {10000, 50, 50},
		"FRONT_ROW": {5000, 100, 100},
		"GA":        {1000, 500, 500},
	}
	for _, tier := range ev.Tiers {
		w, ok := wantTiers[tier.Code]
		if !ok {
			t.Fatalf("unexpected tier code %q", tier.Code)
		}
		if tier.PriceCents != w.price || tier.Capacity != w.capacity || tier.Remaining != w.remaining || tier.SoldOut {
			t.Fatalf("tier %s = price %d capacity %d remaining %d soldOut %v, want %+v soldOut=false",
				tier.Code, tier.PriceCents, tier.Capacity, tier.Remaining, tier.SoldOut, w)
		}
		if tier.MaxPerOrder != 6 {
			t.Fatalf("tier %s maxPerOrder = %d, want 6", tier.Code, tier.MaxPerOrder)
		}
	}

	status, _ = do(t, http.MethodGet, "/api/events", "", "", nil)
	if status != http.StatusOK {
		t.Fatalf("list events status = %d", status)
	}
	status, _ = do(t, http.MethodGet, "/api/events/00000000-0000-4000-8000-000000009999", "", "", nil)
	if status != http.StatusNotFound {
		t.Fatalf("unknown event status = %d, want 404", status)
	}
	status, _ = do(t, http.MethodGet, "/api/events/not-a-uuid", "", "", nil)
	if status != http.StatusNotFound {
		t.Fatalf("malformed event id status = %d, want 404", status)
	}

	status, body = do(t, http.MethodGet, "/api/users", "", "", nil)
	if status != http.StatusOK {
		t.Fatalf("list users status = %d", status)
	}
	var users []service.UserView
	if err := json.Unmarshal(body, &users); err != nil || len(users) != 3 {
		t.Fatalf("expected 3 mock users, got %d err=%v", len(users), err)
	}
}

func TestCreateBookingReservePayAndIdempotentReplay(t *testing.T) {
	resetDB(t)

	body := bookingBody(eventID, item{TierID: gaTierID, Qty: 2})
	status, respBody := do(t, http.MethodPost, "/api/bookings", userAva, "key-success-1", body)
	if status != http.StatusCreated {
		t.Fatalf("status = %d body=%s", status, respBody)
	}
	var booking service.BookingResponse
	if err := json.Unmarshal(respBody, &booking); err != nil {
		t.Fatalf("decode booking: %v", err)
	}
	if booking.Status != "PENDING_PAYMENT" || booking.TotalCents != 2000 || booking.Currency != "USD" {
		t.Fatalf("unexpected reservation: %+v", booking)
	}
	if booking.PaymentURL != "/api/bookings/"+booking.ID+"/payment" {
		t.Fatalf("paymentUrl = %q, want /api/bookings/%s/payment", booking.PaymentURL, booking.ID)
	}
	if len(booking.Items) != 1 || booking.Items[0].Status != "HELD" ||
		booking.Items[0].TierCode != "GA" || booking.Items[0].LineTotalCents != 2000 {
		t.Fatalf("unexpected items: %+v", booking.Items)
	}
	if booking.Payment == nil || booking.Payment.Status != "PENDING" {
		t.Fatalf("unexpected payment: %+v", booking.Payment)
	}
	if got := remaining(t); got != 648 {
		t.Fatalf("event remaining = %d, want 648 after reserve", got)
	}
	if n := scalarInt(t, `SELECT count(*) FROM orders WHERE status = 'PENDING_PAYMENT'`); n != 1 {
		t.Fatalf("pending orders = %d, want 1", n)
	}
	if n := scalarInt(t, `SELECT count(*) FROM payments WHERE status = 'PENDING'`); n != 1 {
		t.Fatalf("pending payments = %d, want 1", n)
	}
	if n := scalarInt(t, `SELECT count(*) FROM outbox_events WHERE event_type = 'order.paid'`); n != 0 {
		t.Fatalf("order.paid outbox events before payment = %d, want 0", n)
	}
	assertInvariant(t)

	// Reserve must not charge: no payment route call yet means no provider ref.
	if n := scalarInt(t, `SELECT count(*) FROM payments WHERE provider_ref IS NOT NULL`); n != 0 {
		t.Fatalf("provider_ref set before payment route: %d", n)
	}

	// Pay via the separate route.
	status, respBody = payBooking(t, userAva, booking.ID, "")
	if status != http.StatusOK {
		t.Fatalf("payment status = %d body=%s", status, respBody)
	}
	var paid service.BookingResponse
	if err := json.Unmarshal(respBody, &paid); err != nil {
		t.Fatalf("decode paid booking: %v", err)
	}
	if paid.ID != booking.ID || paid.Status != "PAID" || paid.PaidAt == nil {
		t.Fatalf("unexpected paid booking: %+v", paid)
	}
	if paid.PaymentURL != "" {
		t.Fatalf("paid booking should not expose paymentUrl, got %q", paid.PaymentURL)
	}
	if len(paid.Items) != 2 && len(paid.Items) != 1 {
		t.Fatalf("unexpected items: %+v", paid.Items)
	}
	if paid.Items[0].Status != "CONFIRMED" {
		t.Fatalf("item not confirmed: %+v", paid.Items[0])
	}
	if paid.Payment == nil || paid.Payment.Status != "SUCCEEDED" || paid.Payment.ProviderRef == nil {
		t.Fatalf("unexpected payment: %+v", paid.Payment)
	}
	if got := remaining(t); got != 648 {
		t.Fatalf("event remaining after pay = %d, want 648", got)
	}
	if n := scalarInt(t, `SELECT count(*) FROM orders WHERE status = 'PAID'`); n != 1 {
		t.Fatalf("paid orders = %d, want 1", n)
	}
	if n := scalarInt(t, `SELECT count(*) FROM payments WHERE status = 'SUCCEEDED'`); n != 1 {
		t.Fatalf("succeeded payments = %d, want 1", n)
	}
	if n := scalarInt(t, `SELECT count(*) FROM outbox_events WHERE event_type = 'order.paid'`); n != 1 {
		t.Fatalf("order.paid outbox events = %d, want 1", n)
	}
	assertInvariant(t)

	// Paying an already-paid booking is idempotent: 200, same booking, no second charge.
	status, respBody = payBooking(t, userAva, booking.ID, "")
	if status != http.StatusOK {
		t.Fatalf("replay payment status = %d body=%s", status, respBody)
	}
	var paidAgain service.BookingResponse
	if err := json.Unmarshal(respBody, &paidAgain); err != nil || paidAgain.ID != booking.ID || paidAgain.Status != "PAID" {
		t.Fatalf("unexpected payment replay: %+v err=%v", paidAgain, err)
	}
	if n := scalarInt(t, `SELECT count(*) FROM payments`); n != 1 {
		t.Fatalf("payments after pay replay = %d, want 1", n)
	}
	if got := remaining(t); got != 648 {
		t.Fatalf("remaining after pay replay = %d, want 648", got)
	}

	// Creation key replay returns the stored PENDING_PAYMENT reservation snapshot.
	status2, respBody2 := do(t, http.MethodPost, "/api/bookings", userAva, "key-success-1", body)
	if status2 != http.StatusCreated {
		t.Fatalf("creation replay status = %d body=%s", status2, respBody2)
	}
	var replay service.BookingResponse
	if err := json.Unmarshal(respBody2, &replay); err != nil {
		t.Fatalf("decode replay: %v", err)
	}
	if replay.ID != booking.ID || replay.Status != "PENDING_PAYMENT" {
		t.Fatalf("creation replay = id %s status %s, want %s/PENDING_PAYMENT", replay.ID, replay.Status, booking.ID)
	}
	if n := scalarInt(t, `SELECT count(*) FROM orders`); n != 1 {
		t.Fatalf("orders after replay = %d, want 1", n)
	}
	if n := scalarInt(t, `SELECT count(*) FROM payments`); n != 1 {
		t.Fatalf("payments after replay = %d, want 1", n)
	}

	// GET booking shows current state (PAID); user bookings returns it too.
	status, respBody = do(t, http.MethodGet, "/api/bookings/"+booking.ID, "", "", nil)
	if status != http.StatusOK {
		t.Fatalf("get booking status = %d body=%s", status, respBody)
	}
	var fetched service.BookingResponse
	if err := json.Unmarshal(respBody, &fetched); err != nil || fetched.Status != "PAID" {
		t.Fatalf("get booking = %+v err=%v", fetched, err)
	}
	status, respBody = do(t, http.MethodGet, "/api/users/"+userAva+"/bookings", "", "", nil)
	if status != http.StatusOK {
		t.Fatalf("list user bookings status = %d body=%s", status, respBody)
	}
	var list []service.BookingResponse
	if err := json.Unmarshal(respBody, &list); err != nil || len(list) != 1 || list[0].ID != booking.ID {
		t.Fatalf("unexpected user bookings: len=%d err=%v", len(list), err)
	}
	status, _ = do(t, http.MethodGet, "/api/bookings/00000000-0000-4000-8000-000000009999", "", "", nil)
	if status != http.StatusNotFound {
		t.Fatalf("unknown booking status = %d, want 404", status)
	}

	// Same creation key with a different payload -> 422, nothing changes.
	status, respBody = do(t, http.MethodPost, "/api/bookings", userAva, "key-success-1",
		bookingBody(eventID, item{TierID: gaTierID, Qty: 3}))
	if status != http.StatusUnprocessableEntity || errCode(t, respBody) != "IDEMPOTENCY_KEY_REUSED" {
		t.Fatalf("reused key status = %d body=%s", status, respBody)
	}
	if n := scalarInt(t, `SELECT count(*) FROM orders`); n != 1 {
		t.Fatalf("orders after reused key = %d, want 1", n)
	}
	if got := remaining(t); got != 648 {
		t.Fatalf("remaining after reused key = %d, want 648", got)
	}
}
func TestConcurrentIdempotentRequests(t *testing.T) {
	resetDB(t)

	body := bookingBody(eventID, item{TierID: gaTierID, Qty: 1})
	const n = 12
	type result struct {
		status int
		body   []byte
		err    error
	}
	results := make([]result, n)
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			status, data, err := doRaw(http.MethodPost, "/api/bookings", userAva, "same-key-concurrent", body)
			results[i] = result{status, data, err}
		}(i)
	}
	close(start)
	wg.Wait()

	ids := map[string]struct{}{}
	created := 0
	for i, r := range results {
		if r.err != nil {
			t.Fatalf("request %d error: %v", i, r.err)
		}
		switch r.status {
		case http.StatusCreated:
			created++
			var b service.BookingResponse
			if err := json.Unmarshal(r.body, &b); err != nil {
				t.Fatalf("request %d decode: %v body=%s", i, err, r.body)
			}
			if b.Status != "PENDING_PAYMENT" {
				t.Fatalf("request %d status = %s, want PENDING_PAYMENT", i, b.Status)
			}
			ids[b.ID] = struct{}{}
		case http.StatusConflict:
			if errCode(t, r.body) != "IDEMPOTENCY_IN_PROGRESS" {
				t.Fatalf("request %d unexpected 409 body=%s", i, r.body)
			}
		default:
			t.Fatalf("request %d unexpected status %d body=%s", i, r.status, r.body)
		}
	}
	if created == 0 {
		t.Fatalf("expected at least one created response")
	}
	if len(ids) != 1 {
		t.Fatalf("expected exactly one distinct booking id, got %d (%v)", len(ids), ids)
	}
	if got := scalarInt(t, `SELECT count(*) FROM orders WHERE status = 'PENDING_PAYMENT'`); got != 1 {
		t.Fatalf("pending orders = %d, want 1", got)
	}
	if got := scalarInt(t, `SELECT count(*) FROM payments WHERE status = 'PENDING'`); got != 1 {
		t.Fatalf("pending payments = %d, want 1", got)
	}
	if got := remaining(t); got != 649 {
		t.Fatalf("event remaining = %d, want 649", got)
	}
	assertInvariant(t)
}
func TestNoOversellUnderConcurrency(t *testing.T) {
	resetDB(t)
	if err := testsupport.SetTierCapacities(testDB, 1, 1, 10); err != nil {
		t.Fatalf("set tier capacities: %v", err)
	}

	const n = 40
	users := make([]string, n)
	for i := range users {
		uid, err := testsupport.CreateUser(testDB, fmt.Sprintf("Load User %d", i+1))
		if err != nil {
			t.Fatalf("create user: %v", err)
		}
		users[i] = uid
	}

	body := bookingBody(eventID, item{TierID: gaTierID, Qty: 1})
	statuses := make([]int, n)
	bodies := make([][]byte, n)
	errs := make([]error, n)
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			statuses[i], bodies[i], errs[i] = doRaw(http.MethodPost, "/api/bookings", users[i], fmt.Sprintf("race-key-%d", i), body)
		}(i)
	}
	close(start)
	wg.Wait()

	counts := map[int]int{}
	for i := 0; i < n; i++ {
		if errs[i] != nil {
			t.Fatalf("request %d error: %v", i, errs[i])
		}
		counts[statuses[i]]++
		if statuses[i] == http.StatusConflict && errCode(t, bodies[i]) != "SOLD_OUT" {
			t.Fatalf("request %d conflict body=%s", i, bodies[i])
		}
	}
	if counts[http.StatusCreated] != 10 {
		t.Fatalf("created = %d, want exactly 10 (statuses=%v)", counts[http.StatusCreated], counts)
	}
	if counts[http.StatusConflict] != 30 {
		t.Fatalf("conflicts = %d, want 30 (statuses=%v)", counts[http.StatusConflict], counts)
	}
	if counts[http.StatusInternalServerError] != 0 {
		t.Fatalf("unexpected 500s: %d", counts[http.StatusInternalServerError])
	}
	if got := tierRemaining(t, gaTierID); got != 0 {
		t.Fatalf("GA remaining = %d, want 0", got)
	}
	if got := remaining(t); got != 2 {
		t.Fatalf("event remaining = %d, want 2 (VIP 1 + Front Row 1 untouched)", got)
	}
	if got := scalarInt(t, `SELECT count(*) FROM orders WHERE status = 'PENDING_PAYMENT'`); got != 10 {
		t.Fatalf("pending orders = %d, want 10", got)
	}
	if got := scalarInt(t, `SELECT count(*) FROM order_items WHERE status = 'HELD'`); got != 10 {
		t.Fatalf("HELD items = %d, want 10", got)
	}
	if got := scalarInt(t, `SELECT count(*) FROM payments WHERE status = 'PENDING'`); got != 10 {
		t.Fatalf("PENDING payments = %d, want 10", got)
	}
	assertInvariant(t)
}

func TestNoOversellWithQuantityGreaterThanOne(t *testing.T) {
	resetDB(t)
	if err := testsupport.SetTierCapacities(testDB, 1, 1, 5); err != nil {
		t.Fatalf("set tier capacities: %v", err)
	}

	const n = 6
	users := make([]string, n)
	for i := range users {
		uid, err := testsupport.CreateUser(testDB, fmt.Sprintf("Qty User %d", i+1))
		if err != nil {
			t.Fatalf("create user: %v", err)
		}
		users[i] = uid
	}

	body := bookingBody(eventID, item{TierID: gaTierID, Qty: 2})
	statuses := make([]int, n)
	errs := make([]error, n)
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			statuses[i], _, errs[i] = doRaw(http.MethodPost, "/api/bookings", users[i], fmt.Sprintf("qty-key-%d", i), body)
		}(i)
	}
	close(start)
	wg.Wait()

	created, conflicts := 0, 0
	for i := 0; i < n; i++ {
		if errs[i] != nil {
			t.Fatalf("request %d error: %v", i, errs[i])
		}
		switch statuses[i] {
		case http.StatusCreated:
			created++
		case http.StatusConflict:
			conflicts++
		default:
			t.Fatalf("request %d status=%d, want 201 or 409", i, statuses[i])
		}
	}
	if created != 2 || conflicts != 4 {
		t.Fatalf("created=%d conflicts=%d, want 2 and 4", created, conflicts)
	}
	if got := tierRemaining(t, gaTierID); got != 1 {
		t.Fatalf("GA remaining = %d, want 1", got)
	}
	if got := scalarInt(t, `SELECT COALESCE(SUM(qty), 0) FROM order_items WHERE status = 'HELD'`); got != 4 {
		t.Fatalf("held qty = %d, want 4", got)
	}
	assertInvariant(t)
}

func TestMultiTierBookingAndAtomicRollback(t *testing.T) {
	resetDB(t)
	// VIP=2, Front Row=1, GA=1 -> event total 4.
	if err := testsupport.SetTierCapacities(testDB, 2, 1, 1); err != nil {
		t.Fatalf("set tier capacities: %v", err)
	}

	// Reserve 2 VIP + 1 GA = 21000 cents, 3 tickets from the event pool.
	body := bookingBody(eventID, item{TierID: vipTierID, Qty: 2}, item{TierID: gaTierID, Qty: 1})
	status, respBody := do(t, http.MethodPost, "/api/bookings", userAva, "multi-ok", body)
	if status != http.StatusCreated {
		t.Fatalf("status = %d body=%s", status, respBody)
	}
	var booking service.BookingResponse
	if err := json.Unmarshal(respBody, &booking); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if booking.Status != "PENDING_PAYMENT" || booking.TotalCents != 21000 || len(booking.Items) != 2 {
		t.Fatalf("unexpected reservation status=%s total=%d items=%d", booking.Status, booking.TotalCents, len(booking.Items))
	}
	for _, it := range booking.Items {
		if it.Status != "HELD" {
			t.Fatalf("item not held: %+v", it)
		}
	}
	if got := remaining(t); got != 1 {
		t.Fatalf("event remaining = %d, want 1", got)
	}
	if tierRemaining(t, vipTierID) != 0 || tierRemaining(t, gaTierID) != 0 {
		t.Fatalf("VIP/GA should be sold out after reserve: VIP=%d GA=%d", tierRemaining(t, vipTierID), tierRemaining(t, gaTierID))
	}
	assertInvariant(t)

	// Pay for the multi-tier reservation -> 200 PAID, all items confirmed.
	status, respBody = payBooking(t, userAva, booking.ID, "")
	if status != http.StatusOK {
		t.Fatalf("payment status = %d body=%s", status, respBody)
	}
	var paid service.BookingResponse
	if err := json.Unmarshal(respBody, &paid); err != nil || paid.Status != "PAID" {
		t.Fatalf("paid booking = %+v err=%v", paid, err)
	}
	for _, it := range paid.Items {
		if it.Status != "CONFIRMED" {
			t.Fatalf("item not confirmed: %+v", it)
		}
	}
	if got := remaining(t); got != 1 {
		t.Fatalf("event remaining after pay = %d, want 1", got)
	}

	// Failure: 1 VIP + 2 GA = 3 tickets, only 1 left -> 409, nothing reserved.
	body2 := bookingBody(eventID, item{TierID: vipTierID, Qty: 1}, item{TierID: gaTierID, Qty: 2})
	status, respBody = do(t, http.MethodPost, "/api/bookings", userKenji, "multi-fail", body2)
	if status != http.StatusConflict || errCode(t, respBody) != "SOLD_OUT" {
		t.Fatalf("status=%d body=%s", status, respBody)
	}
	if got := remaining(t); got != 1 {
		t.Fatalf("after rollback event remaining = %d, want 1", got)
	}
	if got := scalarInt(t, `SELECT count(*) FROM orders`); got != 1 {
		t.Fatalf("orders = %d, want 1 (failed reservation must not create an order)", got)
	}
	if got := scalarInt(t, `SELECT count(*) FROM idempotency_keys WHERE user_id = ?`, userKenji); got != 0 {
		t.Fatalf("idempotency rows for failed reservation = %d, want 0", got)
	}
	if got := scalarInt(t, `SELECT count(*) FROM payments`); got != 1 {
		t.Fatalf("payments = %d, want 1", got)
	}
	assertInvariant(t)
}
func TestPaymentFailureReleasesInventoryAndReplays(t *testing.T) {
	resetDB(t)
	if err := testsupport.SetTierCapacities(testDB, 1, 1, 5); err != nil {
		t.Fatalf("set capacity: %v", err)
	}

	body := bookingBody(eventID, item{TierID: gaTierID, Qty: 2})
	status, respBody := do(t, http.MethodPost, "/api/bookings", userAva, "pay-fail-1", body)
	if status != http.StatusCreated {
		t.Fatalf("reserve status=%d body=%s", status, respBody)
	}
	var booking service.BookingResponse
	if err := json.Unmarshal(respBody, &booking); err != nil {
		t.Fatalf("decode reservation: %v", err)
	}
	if got := tierRemaining(t, gaTierID); got != 3 {
		t.Fatalf("GA remaining after reserve = %d, want 3", got)
	}

	// Payment decline via the payment route.
	status, respBody = payBooking(t, userAva, booking.ID, "fail")
	if status != http.StatusPaymentRequired || errCode(t, respBody) != "PAYMENT_FAILED" {
		t.Fatalf("payment status=%d body=%s", status, respBody)
	}
	if got := tierRemaining(t, gaTierID); got != 5 {
		t.Fatalf("GA remaining = %d, want 5 (release restores inventory)", got)
	}
	if got := scalarInt(t, `SELECT count(*) FROM orders WHERE status = 'PAYMENT_FAILED'`); got != 1 {
		t.Fatalf("failed orders = %d, want 1", got)
	}
	if got := scalarInt(t, `SELECT count(*) FROM order_items WHERE status = 'RELEASED'`); got != 1 {
		t.Fatalf("released items = %d, want 1", got)
	}
	if got := scalarInt(t, `SELECT count(*) FROM payments WHERE status = 'FAILED' AND failure_reason IS NOT NULL`); got != 1 {
		t.Fatalf("failed payments = %d, want 1", got)
	}
	assertInvariant(t)

	// Creation key replay returns the original reservation snapshot; state stays FAILED.
	status, respBody = do(t, http.MethodPost, "/api/bookings", userAva, "pay-fail-1", body)
	if status != http.StatusCreated {
		t.Fatalf("creation replay status=%d body=%s", status, respBody)
	}
	var replay service.BookingResponse
	if err := json.Unmarshal(respBody, &replay); err != nil || replay.ID != booking.ID || replay.Status != "PENDING_PAYMENT" {
		t.Fatalf("unexpected creation replay: %+v err=%v", replay, err)
	}
	if got := scalarInt(t, `SELECT count(*) FROM payments WHERE status = 'FAILED'`); got != 1 {
		t.Fatalf("payment state changed by creation replay")
	}
	if got := tierRemaining(t, gaTierID); got != 5 {
		t.Fatalf("GA remaining after creation replay = %d, want 5", got)
	}

	// Retrying payment on a failed booking replays 402 with no state change.
	status, respBody = payBooking(t, userAva, booking.ID, "")
	if status != http.StatusPaymentRequired || errCode(t, respBody) != "PAYMENT_FAILED" {
		t.Fatalf("failed-booking payment retry status=%d body=%s", status, respBody)
	}
	if got := scalarInt(t, `SELECT count(*) FROM orders`); got != 1 {
		t.Fatalf("orders after payment retry = %d, want 1", got)
	}
	if got := tierRemaining(t, gaTierID); got != 5 {
		t.Fatalf("GA remaining after payment retry = %d, want 5", got)
	}

	// A fresh reservation + successful payment works normally.
	status, respBody = do(t, http.MethodPost, "/api/bookings", userAva, "pay-ok-2", body)
	if status != http.StatusCreated {
		t.Fatalf("new reserve status=%d body=%s", status, respBody)
	}
	var booking2 service.BookingResponse
	if err := json.Unmarshal(respBody, &booking2); err != nil {
		t.Fatalf("decode second reservation: %v", err)
	}
	if got := tierRemaining(t, gaTierID); got != 3 {
		t.Fatalf("GA remaining after new reserve = %d, want 3", got)
	}
	status, respBody = payBooking(t, userAva, booking2.ID, "")
	if status != http.StatusOK {
		t.Fatalf("new payment status=%d body=%s", status, respBody)
	}
	var paid service.BookingResponse
	if err := json.Unmarshal(respBody, &paid); err != nil || paid.Status != "PAID" {
		t.Fatalf("unexpected paid booking: %+v err=%v", paid, err)
	}
	if got := tierRemaining(t, gaTierID); got != 3 {
		t.Fatalf("GA remaining after successful payment = %d, want 3", got)
	}
	assertInvariant(t)
}

// Bucket allocation: an item larger than any single bucket must split across
// buckets; decline/release restores exactly those buckets and the invariant
// view stays empty.
func TestBucketSplitAndRestore(t *testing.T) {
	resetDB(t)
	// VIP=1, Front Row=1, GA=4 -> GA splits into 4 buckets of 1.
	if err := testsupport.SetTierCapacities(testDB, 1, 1, 4); err != nil {
		t.Fatalf("set tier capacities: %v", err)
	}

	// GA has 4 buckets of 1 each; a qty-2 reservation cannot fit one bucket.
	var bucketCount int64
	if err := testDB.Raw(`SELECT count(*) FROM inventory_buckets WHERE event_id = ? AND tier_id = ?`, eventID, gaTierID).Scan(&bucketCount).Error; err != nil {
		t.Fatalf("count GA buckets: %v", err)
	}
	if bucketCount != 4 {
		t.Fatalf("GA buckets = %d, want 4", bucketCount)
	}

	body := bookingBody(eventID, item{TierID: gaTierID, Qty: 2})
	status, respBody := do(t, http.MethodPost, "/api/bookings", userAva, "bucket-split-key", body)
	if status != http.StatusCreated {
		t.Fatalf("reserve status=%d body=%s", status, respBody)
	}
	var booking service.BookingResponse
	if err := json.Unmarshal(respBody, &booking); err != nil {
		t.Fatalf("decode reservation: %v", err)
	}

	var allocAgg struct {
		AllocRows int64
		AllocQty  int64
	}
	if err := testDB.Raw(`SELECT count(*) AS alloc_rows, COALESCE(SUM(ba.qty),0) AS alloc_qty
		FROM booking_allocations ba
		JOIN order_items oi ON oi.id = ba.order_item_id
		WHERE oi.order_id = ?`, booking.ID).Scan(&allocAgg).Error; err != nil {
		t.Fatalf("allocation query: %v", err)
	}
	if allocAgg.AllocRows != 2 || allocAgg.AllocQty != 2 {
		t.Fatalf("allocations rows/qty = %d/%d, want 2/2 (split across two GA buckets)", allocAgg.AllocRows, allocAgg.AllocQty)
	}
	if got := tierRemaining(t, gaTierID); got != 2 {
		t.Fatalf("GA remaining after split reserve = %d, want 2", got)
	}
	// VIP/Front Row untouched.
	if tierRemaining(t, vipTierID) != 1 || tierRemaining(t, frontRowTierID) != 1 {
		t.Fatalf("VIP/FR should be untouched: VIP=%d FR=%d", tierRemaining(t, vipTierID), tierRemaining(t, frontRowTierID))
	}
	var minBucketRemaining int
	if err := testDB.Raw(`SELECT MIN(remaining) FROM inventory_buckets WHERE event_id = ? AND tier_id = ?`, eventID, gaTierID).Scan(&minBucketRemaining).Error; err != nil {
		t.Fatalf("min bucket remaining: %v", err)
	}
	if minBucketRemaining != 0 {
		t.Fatalf("expected at least one drained GA bucket (remaining 0), min=%d", minBucketRemaining)
	}
	assertInvariant(t)

	// Decline releases the split allocations back to their exact buckets.
	status, respBody = payBooking(t, userAva, booking.ID, "fail")
	if status != http.StatusPaymentRequired {
		t.Fatalf("payment status=%d body=%s", status, respBody)
	}
	if got := tierRemaining(t, gaTierID); got != 4 {
		t.Fatalf("GA remaining after release = %d, want 4", got)
	}
	var allFull int64
	if err := testDB.Raw(`SELECT count(*) FROM inventory_buckets WHERE event_id = ? AND tier_id = ? AND remaining = capacity`, eventID, gaTierID).Scan(&allFull).Error; err != nil {
		t.Fatalf("bucket state: %v", err)
	}
	if allFull != 4 {
		t.Fatalf("GA buckets restored to capacity = %d/4", allFull)
	}
	assertInvariant(t)
}

// Payment route validation, ownership and malformed body handling.
func TestPaymentRouteValidationAndOwnership(t *testing.T) {
	resetDB(t)

	// Reserve a booking for Ava.
	body := bookingBody(eventID, item{TierID: gaTierID, Qty: 1})
	status, respBody := do(t, http.MethodPost, "/api/bookings", userAva, "own-key", body)
	if status != http.StatusCreated {
		t.Fatalf("reserve status=%d body=%s", status, respBody)
	}
	var b service.BookingResponse
	if err := json.Unmarshal(respBody, &b); err != nil {
		t.Fatalf("decode reservation: %v", err)
	}

	cases := []struct {
		name       string
		path       string
		userID     string
		body       any
		wantStatus int
		wantCode   string
	}{
		{"missing user", "/api/bookings/" + b.ID + "/payment", "", map[string]any{}, 400, "USER_REQUIRED"},
		{"malformed user", "/api/bookings/" + b.ID + "/payment", "nope", map[string]any{}, 400, "INVALID_USER_ID"},
		{"malformed booking id", "/api/bookings/not-a-uuid/payment", userAva, map[string]any{}, 404, "BOOKING_NOT_FOUND"},
		{"unknown booking", "/api/bookings/00000000-0000-4000-8000-000000009999/payment", userAva, map[string]any{}, 404, "BOOKING_NOT_FOUND"},
		{"wrong user", "/api/bookings/" + b.ID + "/payment", userKenji, map[string]any{}, 403, "FORBIDDEN"},
		{"invalid json body", "/api/bookings/" + b.ID + "/payment", userAva, "{bad", 400, "INVALID_REQUEST"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			status, body, err := doRaw(http.MethodPost, tc.path, tc.userID, "", tc.body)
			if err != nil {
				t.Fatalf("request: %v", err)
			}
			if status != tc.wantStatus {
				t.Fatalf("status = %d, want %d body=%s", status, tc.wantStatus, body)
			}
			if got := errCode(t, body); got != tc.wantCode {
				t.Fatalf("error code = %q, want %q (body=%s)", got, tc.wantCode, body)
			}
		})
	}

	// None of the rejected attempts changed the booking state.
	if got := scalarInt(t, `SELECT count(*) FROM orders WHERE status = 'PENDING_PAYMENT'`); got != 1 {
		t.Fatalf("order should still be PENDING_PAYMENT, count=%d", got)
	}
	if got := scalarInt(t, `SELECT count(*) FROM payments WHERE status = 'PENDING'`); got != 1 {
		t.Fatalf("payment should still be PENDING, count=%d", got)
	}
	if got := remaining(t); got != 649 {
		t.Fatalf("remaining = %d, want 649", got)
	}

	// Owner pays with an empty body -> success.
	status, respBody = do(t, http.MethodPost, "/api/bookings/"+b.ID+"/payment", userAva, "", nil)
	if status != http.StatusOK {
		t.Fatalf("owner payment status=%d body=%s", status, respBody)
	}
}
func TestSoldOutPrecheckAndReplayAfterSellOut(t *testing.T) {
	resetDB(t)
	if err := testsupport.SetTierCapacities(testDB, 5, 5, 4); err != nil {
		t.Fatalf("set capacities: %v", err)
	}

	body := bookingBody(eventID, item{TierID: gaTierID, Qty: 4})
	status, respBody := do(t, http.MethodPost, "/api/bookings", userAva, "sellout-key-1", body)
	if status != http.StatusCreated {
		t.Fatalf("reserve status = %d body=%s", status, respBody)
	}
	var booking service.BookingResponse
	if err := json.Unmarshal(respBody, &booking); err != nil {
		t.Fatalf("decode booking: %v", err)
	}
	if got := tierRemaining(t, gaTierID); got != 0 {
		t.Fatalf("GA remaining = %d, want 0", got)
	}
	assertInvariant(t)

	// New key on a sold-out tier takes the read-only fast path: 409 with no
	// order, item, payment or idempotency row left behind.
	status, respBody = do(t, http.MethodPost, "/api/bookings", userKenji, "sellout-key-2", bookingBody(eventID, item{TierID: gaTierID, Qty: 1}))
	if status != http.StatusConflict || errCode(t, respBody) != "SOLD_OUT" {
		t.Fatalf("sold out status = %d body=%s", status, respBody)
	}
	if n := scalarInt(t, `SELECT count(*) FROM orders`); n != 1 {
		t.Fatalf("orders after sold-out precheck = %d, want 1", n)
	}
	if n := scalarInt(t, `SELECT count(*) FROM payments`); n != 1 {
		t.Fatalf("payments after sold-out precheck = %d, want 1", n)
	}
	if n := scalarInt(t, `SELECT count(*) FROM order_items`); n != 1 {
		t.Fatalf("order_items after sold-out precheck = %d, want 1", n)
	}
	if n := scalarInt(t, `SELECT count(*) FROM idempotency_keys`); n != 1 {
		t.Fatalf("idempotency_keys after sold-out precheck = %d, want 1", n)
	}
	if got := tierRemaining(t, gaTierID); got != 0 {
		t.Fatalf("GA remaining after failed precheck = %d, want 0", got)
	}
	assertInvariant(t)

	// Replaying the original completed key must still return its stored 201
	// snapshot even though the tier is sold out now.
	status, respBody = do(t, http.MethodPost, "/api/bookings", userAva, "sellout-key-1", body)
	if status != http.StatusCreated {
		t.Fatalf("replay after sold-out status = %d body=%s", status, respBody)
	}
	var replay service.BookingResponse
	if err := json.Unmarshal(respBody, &replay); err != nil {
		t.Fatalf("decode replay: %v", err)
	}
	if replay.ID != booking.ID || replay.Status != "PENDING_PAYMENT" {
		t.Fatalf("replay mismatch: got %+v want id %s", replay, booking.ID)
	}
	if n := scalarInt(t, `SELECT count(*) FROM orders`); n != 1 {
		t.Fatalf("orders after replay = %d, want 1", n)
	}
	assertInvariant(t)
}

func TestValidationErrors(t *testing.T) {
	resetDB(t)

	cases := []struct {
		name     string
		path     string
		userID   string
		idemKey  string
		body     any
		wantCode int
		wantErr  string
	}{
		{"missing user", "/api/bookings", "", "v-1", bookingBody(eventID, item{TierID: gaTierID, Qty: 1}), 400, "USER_REQUIRED"},
		{"malformed user", "/api/bookings", "nope", "v-1", bookingBody(eventID, item{TierID: gaTierID, Qty: 1}), 400, "INVALID_USER_ID"},
		{"unknown user", "/api/bookings", "00000000-0000-4000-8000-000000009999", "v-1", bookingBody(eventID, item{TierID: gaTierID, Qty: 1}), 404, "USER_NOT_FOUND"},
		{"missing idempotency key", "/api/bookings", userAva, "", bookingBody(eventID, item{TierID: gaTierID, Qty: 1}), 400, "IDEMPOTENCY_KEY_REQUIRED"},
		{"idempotency key too long", "/api/bookings", userAva, strings.Repeat("k", 129), bookingBody(eventID, item{TierID: gaTierID, Qty: 1}), 400, "INVALID_IDEMPOTENCY_KEY"},
		{"invalid json", "/api/bookings", userAva, "v-1", "{not json", 400, "INVALID_REQUEST"},
		{"empty items", "/api/bookings", userAva, "v-1", bookingBody(eventID), 400, "INVALID_REQUEST"},
		{"zero qty", "/api/bookings", userAva, "v-1", bookingBody(eventID, item{TierID: gaTierID, Qty: 0}), 400, "INVALID_REQUEST"},
		{"negative qty", "/api/bookings", userAva, "v-1", bookingBody(eventID, item{TierID: gaTierID, Qty: -2}), 400, "INVALID_REQUEST"},
		{"duplicate tier", "/api/bookings", userAva, "v-1", bookingBody(eventID, item{TierID: gaTierID, Qty: 1}, item{TierID: gaTierID, Qty: 2}), 400, "INVALID_REQUEST"},
		{"qty above max per order", "/api/bookings", userAva, "v-1", bookingBody(eventID, item{TierID: gaTierID, Qty: 7}), 400, "QUANTITY_LIMIT_EXCEEDED"},
		{"missing tier id", "/api/bookings", userAva, "v-1", bookingBody(eventID, item{TierID: "", Qty: 1}), 400, "INVALID_REQUEST"},
		{"malformed tier id", "/api/bookings", userAva, "v-1", bookingBody(eventID, item{TierID: "not-a-uuid", Qty: 1}), 400, "INVALID_REQUEST"},
		{"too many items", "/api/bookings", userAva, "v-1", tooManyItemsBody(), 400, "INVALID_REQUEST"},
		{"unknown tier", "/api/bookings", userAva, "v-1", bookingBody(eventID, item{TierID: "00000000-0000-4000-8000-000000009999", Qty: 1}), 400, "INVALID_TIER"},
		{"unknown event", "/api/bookings", userAva, "v-1", bookingBody("00000000-0000-4000-8000-000000009999", item{TierID: gaTierID, Qty: 1}), 404, "EVENT_NOT_FOUND"},
		{"malformed event", "/api/bookings", userAva, "v-1", bookingBody("not-a-uuid", item{TierID: gaTierID, Qty: 1}), 400, "INVALID_REQUEST"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			status, body := do(t, http.MethodPost, tc.path, tc.userID, tc.idemKey, tc.body)
			if status != tc.wantCode {
				t.Fatalf("status = %d, want %d body=%s", status, tc.wantCode, body)
			}
			if got := errCode(t, body); got != tc.wantErr {
				t.Fatalf("error code = %q, want %q (body=%s)", got, tc.wantErr, body)
			}
		})
	}

	if got := scalarInt(t, `SELECT count(*) FROM orders`); got != 0 {
		t.Fatalf("orders created by rejected requests = %d, want 0", got)
	}
	if got := remaining(t); got != 650 {
		t.Fatalf("GA remaining = %d, want 650", got)
	}

	status, body := do(t, http.MethodGet, "/api/users/00000000-0000-4000-8000-000000009999/bookings", "", "", nil)
	if status != 404 || errCode(t, body) != "USER_NOT_FOUND" {
		t.Fatalf("unknown user bookings status=%d body=%s", status, body)
	}
	status, body = do(t, http.MethodGet, "/api/users/not-a-uuid/bookings", "", "", nil)
	if status != 404 || errCode(t, body) != "USER_NOT_FOUND" {
		t.Fatalf("malformed user bookings status=%d body=%s", status, body)
	}
}

func tooManyItemsBody() map[string]any {
	items := make([]item, 21)
	for i := range items {
		items[i] = item{TierID: fmt.Sprintf("30000000-0000-4000-8000-%012d", i+100), Qty: 1}
	}
	return bookingBody(eventID, items...)
}

// With an unreachable database every handler maps errors to its 5xx envelope
// and healthz reports 503. Covers writeInternal and the handler error branches.
func TestErrorPathsWithClosedDatabase(t *testing.T) {
	db, err := testsupport.OpenTestDBName("ticket_test_api")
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

	core, obs := observer.New(zapcore.WarnLevel)
	obsLogger := zap.New(core)
	broken := httptest.NewServer(api.NewRouter(service.New(db, obsLogger), obsLogger))
	defer broken.Close()

	cases := []struct {
		name       string
		method     string
		path       string
		userID     string
		idemKey    string
		body       any
		wantStatus int
		wantCode   string
	}{
		{"healthz db down", http.MethodGet, "/healthz", "", "", nil, 503, "DATABASE_UNAVAILABLE"},
		{"list events error", http.MethodGet, "/api/events", "", "", nil, 500, "INTERNAL_ERROR"},
		{"get event error", http.MethodGet, "/api/events/" + eventID, "", "", nil, 500, "INTERNAL_ERROR"},
		{"list users error", http.MethodGet, "/api/users", "", "", nil, 500, "INTERNAL_ERROR"},
		{"get booking error", http.MethodGet, "/api/bookings/00000000-0000-4000-8000-000000000123", "", "", nil, 500, "INTERNAL_ERROR"},
		{"list user bookings error", http.MethodGet, "/api/users/" + userAva + "/bookings", "", "", nil, 500, "INTERNAL_ERROR"},
		{"create booking error", http.MethodPost, "/api/bookings", userAva, "broken-key", bookingBody(eventID, item{TierID: gaTierID, Qty: 1}), 500, "INTERNAL_ERROR"},
		{"pay booking error", http.MethodPost, "/api/bookings/00000000-0000-4000-8000-000000000123/payment", userAva, "", map[string]any{}, 500, "INTERNAL_ERROR"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			status, body, err := doRawURL(broken.URL, tc.method, tc.path, tc.userID, tc.idemKey, tc.body)
			if err != nil {
				t.Fatalf("request: %v", err)
			}
			if status != tc.wantStatus {
				t.Fatalf("status = %d, want %d body=%s", status, tc.wantStatus, body)
			}
			if got := errCode(t, body); got != tc.wantCode {
				t.Fatalf("error code = %q, want %q (body=%s)", got, tc.wantCode, body)
			}
		})
	}

	healthLogs := obs.FilterMessage("health check failed: database unavailable").All()
	if len(healthLogs) != 1 {
		t.Fatalf("expected one health check failure log entry, got %d (all logs: %v)", len(healthLogs), obs.All())
	}
	healthEntry := healthLogs[0]
	if healthEntry.Level != zapcore.ErrorLevel {
		t.Fatalf("health log level = %v, want ERROR", healthEntry.Level)
	}
	var hasReqID, hasErr bool
	for _, f := range healthEntry.Context {
		if f.Key == "request_id" && f.String != "" {
			hasReqID = true
		}
		if f.Key == "error" {
			hasErr = true
		}
	}
	if !hasReqID || !hasErr {
		t.Fatalf("health log missing request_id/error fields: %+v", healthEntry.Context)
	}
}

// requestLogger emits one structured line per request with correlation fields
// (request_id, method, path, status, latency, user_id) and echoes X-Request-Id.
func TestRequestLoggingAndRequestID(t *testing.T) {
	core, obs := observer.New(zapcore.InfoLevel)
	lg := zap.New(core)
	srv := httptest.NewServer(api.NewRouter(service.New(testDB, lg), lg))
	defer srv.Close()

	req, err := http.NewRequest(http.MethodGet, srv.URL+"/api/events/"+eventID, nil)
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	req.Header.Set("X-Request-Id", "test-request-id-123")
	req.Header.Set("X-User-Id", userAva)
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	_, _ = io.Copy(io.Discard, resp.Body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status = %d, want 200", resp.StatusCode)
	}
	if got := resp.Header.Get("X-Request-Id"); got != "test-request-id-123" {
		t.Fatalf("X-Request-Id response header = %q", got)
	}

	reqLogs := obs.FilterMessage("http request").All()
	if len(reqLogs) != 1 {
		t.Fatalf("expected 1 http request log, got %d", len(reqLogs))
	}
	entry := reqLogs[0]
	if entry.Level != zapcore.InfoLevel {
		t.Fatalf("request log level = %v, want INFO", entry.Level)
	}
	got := map[string]string{}
	for _, f := range entry.Context {
		switch f.Type {
		case zapcore.StringType:
			got[f.Key] = f.String
		case zapcore.Int64Type, zapcore.Int32Type:
			got[f.Key] = fmt.Sprintf("%d", f.Integer)
		case zapcore.DurationType:
			got[f.Key] = "present"
		}
	}
	want := map[string]string{
		"request_id": "test-request-id-123",
		"method":     "GET",
		"path":       "/api/events/" + eventID,
		"user_id":    userAva,
		"status":     "200",
		"latency":    "present",
	}
	for k, v := range want {
		if got[k] != v {
			t.Fatalf("request log field %s = %q, want %q (fields=%+v)", k, got[k], v, entry.Context)
		}
	}

	// Missing X-Request-Id generates a UUID and echoes it.
	req2, err := http.NewRequest(http.MethodGet, srv.URL+"/api/users", nil)
	if err != nil {
		t.Fatalf("new request 2: %v", err)
	}
	resp2, err := client.Do(req2)
	if err != nil {
		t.Fatalf("request 2: %v", err)
	}
	_, _ = io.Copy(io.Discard, resp2.Body)
	resp2.Body.Close()
	genID := resp2.Header.Get("X-Request-Id")
	if genID == "" {
		t.Fatalf("expected generated X-Request-Id header")
	}
	if _, err := uuid.Parse(genID); err != nil {
		t.Fatalf("generated request id %q is not a UUID: %v", genID, err)
	}

	// 4xx responses are logged at WARN with the status field.
	req3, err := http.NewRequest(http.MethodGet, srv.URL+"/api/events/00000000-0000-4000-8000-000000009999", nil)
	if err != nil {
		t.Fatalf("new request 3: %v", err)
	}
	resp3, err := client.Do(req3)
	if err != nil {
		t.Fatalf("request 3: %v", err)
	}
	_, _ = io.Copy(io.Discard, resp3.Body)
	resp3.Body.Close()
	if resp3.StatusCode != http.StatusNotFound {
		t.Fatalf("status = %d, want 404", resp3.StatusCode)
	}
	warnLogs := obs.FilterMessage("http request").FilterLevelExact(zapcore.WarnLevel).All()
	if len(warnLogs) != 1 {
		t.Fatalf("expected 1 warn-level request log for the 404, got %d", len(warnLogs))
	}
	warnStatus := ""
	for _, f := range warnLogs[0].Context {
		if f.Key == "status" {
			warnStatus = fmt.Sprintf("%d", f.Integer)
		}
	}
	if warnStatus != "404" {
		t.Fatalf("warn request log status = %q, want 404", warnStatus)
	}
}

func TestCORSPreflight(t *testing.T) {
	req, err := http.NewRequest(http.MethodOptions, ts.URL+"/api/events", nil)
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("options request: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("status = %d, want 204", resp.StatusCode)
	}
	if resp.Header.Get("Access-Control-Allow-Origin") != "*" {
		t.Fatalf("Allow-Origin = %q, want *", resp.Header.Get("Access-Control-Allow-Origin"))
	}
	if !strings.Contains(resp.Header.Get("Access-Control-Allow-Headers"), "Idempotency-Key") {
		t.Fatalf("Allow-Headers = %q, missing Idempotency-Key", resp.Header.Get("Access-Control-Allow-Headers"))
	}
	if resp.Header.Get("Access-Control-Allow-Methods") == "" {
		t.Fatalf("Allow-Methods header missing")
	}
}

func TestNewRouterOutsideTestMode(t *testing.T) {
	oldMode := gin.Mode()
	oldWriter := gin.DefaultWriter
	gin.DefaultWriter = io.Discard
	gin.SetMode(gin.DebugMode)
	defer func() {
		gin.SetMode(oldMode)
		gin.DefaultWriter = oldWriter
	}()
	if r := api.NewRouter(service.New(testDB)); r == nil {
		t.Fatalf("NewRouter returned nil")
	}
}

// Ensure the test binary does not accidentally talk to the dev database.
func TestSuiteUsesTestDatabase(t *testing.T) {
	var dbName string
	if err := testDB.WithContext(context.Background()).Raw(`SELECT current_database()`).Scan(&dbName).Error; err != nil {
		t.Fatalf("current_database: %v", err)
	}
	if dbName != "ticket_test_api" {
		t.Fatalf("tests are running against %q, expected ticket_test_api", dbName)
	}
}

// Required headers are validated before JSON decoding, and oversized JSON
// bodies are rejected with 413 instead of being read unbounded.
func TestRequestHardeningAndValidationOrder(t *testing.T) {
	resetDB(t)

	status, body, err := doRaw(http.MethodPost, "/api/bookings", "", "k-hardening", "{not json")
	if err != nil {
		t.Fatalf("missing user request: %v", err)
	}
	if status != http.StatusBadRequest || errCode(t, body) != "USER_REQUIRED" {
		t.Fatalf("missing user + bad json: status=%d body=%s", status, body)
	}

	status, body, err = doRaw(http.MethodPost, "/api/bookings", userAva, "", "{not json")
	if err != nil {
		t.Fatalf("missing idem request: %v", err)
	}
	if status != http.StatusBadRequest || errCode(t, body) != "IDEMPOTENCY_KEY_REQUIRED" {
		t.Fatalf("missing idem + bad json: status=%d body=%s", status, body)
	}

	status, body, err = doRaw(http.MethodPost, "/api/bookings/"+uuid.NewString()+"/payment", "", "", "{not json")
	if err != nil {
		t.Fatalf("payment missing user request: %v", err)
	}
	if status != http.StatusBadRequest || errCode(t, body) != "USER_REQUIRED" {
		t.Fatalf("payment missing user + bad json: status=%d body=%s", status, body)
	}

	oversized := `{"eventId":"` + eventID + `","items":[],"padding":"` + strings.Repeat("a", 70*1024) + `"}`
	status, body, err = doRaw(http.MethodPost, "/api/bookings", userAva, "k-oversized", oversized)
	if err != nil {
		t.Fatalf("oversized request: %v", err)
	}
	if status != http.StatusRequestEntityTooLarge || errCode(t, body) != "REQUEST_TOO_LARGE" {
		t.Fatalf("oversized body: status=%d body=%s", status, body)
	}
	if got := scalarInt(t, `SELECT count(*) FROM orders`); got != 0 {
		t.Fatalf("orders created by rejected requests = %d, want 0", got)
	}
}
