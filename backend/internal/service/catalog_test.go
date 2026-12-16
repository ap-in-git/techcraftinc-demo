package service

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// countingLogger counts SELECT statements issued through a GORM session.
type countingLogger struct {
	logger.Interface
	selects int
}

func (l *countingLogger) Trace(ctx context.Context, begin time.Time, fc func() (string, int64), err error) {
	sql, _ := fc()
	if strings.HasPrefix(strings.ToUpper(strings.TrimSpace(sql)), "SELECT") {
		l.selects++
	}
}

// ListEvents must load events, global ticket tiers and bucket availability in
// three SELECTs regardless of how many events exist; every event carries the
// same tiers while inventory lives in its buckets.
func TestListEventsBatchesTierQueries(t *testing.T) {
	resetSvcDB(t)

	// Two extra events; ticket tiers are global and not tied to an event.
	if err := svcDB.Exec(`INSERT INTO events (id, slug, name, venue, starts_at, timezone, currency)
		VALUES
		  ('40000000-0000-4000-8000-000000000002', 'second-show', 'Second Show', 'Harbor Hall', '2026-08-01T20:00:00Z', 'UTC', 'USD'),
		  ('40000000-0000-4000-8000-000000000003', 'third-show', 'Third Show', 'Arena Two', '2026-09-01T20:00:00Z', 'UTC', 'USD')`).Error; err != nil {
		t.Fatalf("insert extra events: %v", err)
	}
	// Sell out the seed event and third event by draining their buckets.
	if err := svcDB.Exec(`UPDATE inventory_buckets SET remaining = 0 WHERE event_id IN (?, '40000000-0000-4000-8000-000000000003')`, svcEventID).Error; err != nil {
		t.Fatalf("drain buckets: %v", err)
	}

	cl := &countingLogger{Interface: logger.Default.LogMode(logger.Silent)}
	svc := New(svcDB.Session(&gorm.Session{Logger: cl}))

	events, err := svc.ListEvents(context.Background())
	if err != nil {
		t.Fatalf("ListEvents: %v", err)
	}
	if len(events) != 3 {
		t.Fatalf("events = %d, want 3", len(events))
	}
	if cl.selects != 3 {
		t.Fatalf("ListEvents issued %d SELECT queries, want 3 (events + tiers + bucket sums)", cl.selects)
	}

	// Ordered by starts_at.
	if events[0].Slug != "midnight-sky-tour" || events[1].Slug != "second-show" || events[2].Slug != "third-show" {
		t.Fatalf("unexpected event order: %s, %s, %s", events[0].Slug, events[1].Slug, events[2].Slug)
	}

	// Event inventory is derived from tiers/buckets (all events share tiers:
	// VIP 50 + Front Row 100 + GA 500 = 650).
	if events[0].Capacity != 650 || events[0].Remaining != 0 || !events[0].SoldOut {
		t.Fatalf("seed event inventory unexpected: capacity=%d remaining=%d soldOut=%v",
			events[0].Capacity, events[0].Remaining, events[0].SoldOut)
	}
	if events[1].Capacity != 650 || events[1].Remaining != 650 || events[1].SoldOut {
		t.Fatalf("second event inventory unexpected: capacity=%d remaining=%d soldOut=%v",
			events[1].Capacity, events[1].Remaining, events[1].SoldOut)
	}
	if events[2].Capacity != 650 || events[2].Remaining != 0 || !events[2].SoldOut {
		t.Fatalf("third event inventory unexpected: capacity=%d remaining=%d soldOut=%v",
			events[2].Capacity, events[2].Remaining, events[2].SoldOut)
	}

	// Every event gets the same global tiers ordered VIP, FRONT_ROW, GA.
	for i, ev := range events {
		if len(ev.Tiers) != 3 {
			t.Fatalf("event[%d] tiers = %d, want 3", i, len(ev.Tiers))
		}
		if ev.Tiers[0].Code != "VIP" || ev.Tiers[1].Code != "FRONT_ROW" || ev.Tiers[2].Code != "GA" {
			t.Fatalf("event[%d] tier order = %s, %s, %s", i, ev.Tiers[0].Code, ev.Tiers[1].Code, ev.Tiers[2].Code)
		}
		if ev.Tiers[0].PriceCents != 10000 || ev.Tiers[1].PriceCents != 5000 || ev.Tiers[2].PriceCents != 1000 {
			t.Fatalf("event[%d] unexpected tier prices: %+v", i, ev.Tiers)
		}
		if ev.Tiers[0].Capacity != 50 || ev.Tiers[1].Capacity != 100 || ev.Tiers[2].Capacity != 500 {
			t.Fatalf("event[%d] unexpected tier capacities: %+v", i, ev.Tiers)
		}
		if ev.Tiers[0].MaxPerOrder != 6 {
			t.Fatalf("event[%d] unexpected maxPerOrder: %+v", i, ev.Tiers[0])
		}
		if i == 1 {
			if ev.Tiers[0].Remaining != 50 || ev.Tiers[1].Remaining != 100 || ev.Tiers[2].Remaining != 500 {
				t.Fatalf("second event tier remaining unexpected: %+v", ev.Tiers)
			}
		} else {
			for _, tier := range ev.Tiers {
				if tier.Remaining != 0 || !tier.SoldOut {
					t.Fatalf("event[%d] tier %s should be sold out: %+v", i, tier.Code, tier)
				}
			}
		}
	}
	if events[0].Tiers[0].ID != events[1].Tiers[0].ID {
		t.Fatalf("expected shared global tier IDs across events")
	}
}

func TestListEventsWithNoEvents(t *testing.T) {
	resetSvcDB(t)
	if err := svcDB.Exec(`TRUNCATE TABLE events CASCADE`).Error; err != nil {
		t.Fatalf("truncate events: %v", err)
	}
	svc := New(svcDB)
	events, err := svc.ListEvents(context.Background())
	if err != nil {
		t.Fatalf("ListEvents: %v", err)
	}
	if events == nil || len(events) != 0 {
		t.Fatalf("events = %#v, want empty non-nil slice", events)
	}
}

func TestListEventsWithNoTiers(t *testing.T) {
	resetSvcDB(t)
	if err := svcDB.Exec(`TRUNCATE TABLE ticket_tiers CASCADE`).Error; err != nil {
		t.Fatalf("truncate tiers: %v", err)
	}
	svc := New(svcDB)
	events, err := svc.ListEvents(context.Background())
	if err != nil {
		t.Fatalf("ListEvents: %v", err)
	}
	if len(events) != 1 {
		t.Fatalf("events = %d, want 1", len(events))
	}
	if events[0].Capacity != 0 || events[0].Remaining != 0 || !events[0].SoldOut {
		t.Fatalf("event inventory without tiers: capacity=%d remaining=%d soldOut=%v, want 0/0/true",
			events[0].Capacity, events[0].Remaining, events[0].SoldOut)
	}
	if events[0].Tiers == nil || len(events[0].Tiers) != 0 {
		t.Fatalf("expected empty non-nil tiers slice, got %#v", events[0].Tiers)
	}
}

// ListUserBookings must batch items and payments instead of issuing per-order
// queries: user existence + orders + items + payments = 4 SELECTs.
func TestListUserBookingsBatchesQueries(t *testing.T) {
	resetSvcDB(t)

	svc := New(svcDB)
	created := make(map[string]struct{}, 5)
	for i := 0; i < 5; i++ {
		input := CreateBookingInput{EventID: svcEventID, Items: []ItemInput{{TierID: svcGAID, Qty: 1}}}
		status, body, err := svc.CreateBooking(context.Background(), svcUserAva, "list-batch-"+string(rune('a'+i)), input)
		if err != nil || status != 201 {
			t.Fatalf("reserve %d: status=%d err=%v body=%s", i, status, err, body)
		}
		var resp BookingResponse
		if err := json.Unmarshal(body, &resp); err != nil {
			t.Fatalf("decode reservation %d: %v", i, err)
		}
		created[resp.ID] = struct{}{}
	}

	cl := &countingLogger{Interface: logger.Default.LogMode(logger.Silent)}
	batched := New(svcDB.Session(&gorm.Session{Logger: cl}))
	bookings, err := batched.ListUserBookings(context.Background(), svcUserAva)
	if err != nil {
		t.Fatalf("ListUserBookings: %v", err)
	}
	if len(bookings) != 5 {
		t.Fatalf("bookings = %d, want 5", len(bookings))
	}
	if cl.selects != 4 {
		t.Fatalf("ListUserBookings issued %d SELECT queries, want 4 (user + orders + items + payments)", cl.selects)
	}
	for _, b := range bookings {
		if _, ok := created[b.ID]; !ok {
			t.Fatalf("unexpected booking id %s", b.ID)
		}
		if len(b.Items) != 1 || b.Items[0].Qty != 1 {
			t.Fatalf("booking %s items = %+v, want 1 GA item", b.ID, b.Items)
		}
		if b.Payment == nil || b.Payment.Status != "PENDING" {
			t.Fatalf("booking %s payment = %+v, want PENDING", b.ID, b.Payment)
		}
		if b.PaymentURL != "/api/bookings/"+b.ID+"/payment" {
			t.Fatalf("booking %s paymentUrl = %q", b.ID, b.PaymentURL)
		}
	}
}
