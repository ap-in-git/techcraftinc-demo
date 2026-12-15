package service

import (
	"context"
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

// ListEvents must load every event's tiers in one batched query (2 SELECTs
// total: events + tiers), not one query per event (N+1).
func TestListEventsBatchesTierQueries(t *testing.T) {
	resetSvcDB(t)

	// Extra event with two tiers and another event with zero tiers.
	if err := svcDB.Exec(`INSERT INTO events (id, slug, name, venue, starts_at, timezone, currency)
		VALUES ('40000000-0000-4000-8000-000000000002', 'second-show', 'Second Show', 'Harbor Hall',
		        '2026-08-01T20:00:00Z', 'UTC', 'USD')`).Error; err != nil {
		t.Fatalf("insert second event: %v", err)
	}
	if err := svcDB.Exec(`INSERT INTO ticket_tiers (id, event_id, code, name, price_cents, capacity, remaining, max_per_order, sort_order)
		VALUES
		  ('50000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000002', 'VIP', 'VIP', 20000, 10, 10, 2, 1),
		  ('50000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000002', 'GA', 'GA', 1500, 40, 0, 4, 2)`).Error; err != nil {
		t.Fatalf("insert second event tiers: %v", err)
	}
	if err := svcDB.Exec(`INSERT INTO events (id, slug, name, venue, starts_at, timezone, currency)
		VALUES ('40000000-0000-4000-8000-000000000003', 'no-tier-show', 'No Tier Show', 'Empty Room',
		        '2026-09-01T20:00:00Z', 'UTC', 'USD')`).Error; err != nil {
		t.Fatalf("insert third event: %v", err)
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
	if cl.selects != 2 {
		t.Fatalf("ListEvents issued %d SELECT queries, want 2 (events + batched tiers)", cl.selects)
	}

	// Ordered by starts_at, tiers grouped per event and ordered by sort_order.
	if events[0].Slug != "midnight-sky-tour" || events[1].Slug != "second-show" || events[2].Slug != "no-tier-show" {
		t.Fatalf("unexpected event order: %s, %s, %s", events[0].Slug, events[1].Slug, events[2].Slug)
	}
	if len(events[0].Tiers) != 3 {
		t.Fatalf("seed event tiers = %d, want 3", len(events[0].Tiers))
	}
	if len(events[1].Tiers) != 2 {
		t.Fatalf("second event tiers = %d, want 2", len(events[1].Tiers))
	}
	if events[1].Tiers[0].Code != "VIP" || events[1].Tiers[1].Code != "GA" {
		t.Fatalf("second event tier order = %s, %s", events[1].Tiers[0].Code, events[1].Tiers[1].Code)
	}
	if events[1].Tiers[1].Remaining != 0 || !events[1].Tiers[1].SoldOut {
		t.Fatalf("expected second event GA to be sold out: %+v", events[1].Tiers[1])
	}
	if events[2].Tiers == nil || len(events[2].Tiers) != 0 {
		t.Fatalf("event with no tiers should have an empty non-nil tiers slice, got %#v", events[2].Tiers)
	}

	// Sanity: event-specific data is not mixed across events.
	if events[1].Tiers[0].PriceCents != 20000 || events[0].Tiers[0].PriceCents != 10000 {
		t.Fatalf("tier data leaked across events: seed=%d second=%d", events[0].Tiers[0].PriceCents, events[1].Tiers[0].PriceCents)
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
