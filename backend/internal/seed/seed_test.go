package seed_test

import (
	"log"
	"os"
	"testing"
	"time"

	"gorm.io/gorm"

	"ticketbooking/internal/seed"
	"ticketbooking/internal/testsupport"
)

var seedDB *gorm.DB

func TestMain(m *testing.M) {
	var err error
	seedDB, err = testsupport.OpenTestDBName("ticket_test_seed")
	if err != nil {
		log.Fatalf("open seed test db: %v (is the podman Postgres container running?)", err)
	}
	if err := seed.Reset(seedDB); err != nil {
		log.Fatalf("reset seed test db: %v", err)
	}
	os.Exit(m.Run())
}

func count(t *testing.T, table string) int64 {
	t.Helper()
	var n int64
	if err := seedDB.Raw("SELECT count(*) FROM " + table).Scan(&n).Error; err != nil {
		t.Fatalf("count %s: %v", table, err)
	}
	return n
}

func TestApplyIsIdempotentAndResetRestoresBaseline(t *testing.T) {
	if err := seed.Reset(seedDB); err != nil {
		t.Fatalf("reset: %v", err)
	}
	// Apply twice: no duplicates.
	if err := seed.Apply(seedDB); err != nil {
		t.Fatalf("apply 1: %v", err)
	}
	if err := seed.Apply(seedDB); err != nil {
		t.Fatalf("apply 2: %v", err)
	}
	if got := count(t, "events"); got != 1 {
		t.Fatalf("events = %d, want 1", got)
	}
	if got := count(t, "ticket_tiers"); got != 3 {
		t.Fatalf("ticket_tiers = %d, want 3", got)
	}
	if got := count(t, "users"); got != 3 {
		t.Fatalf("users = %d, want 3", got)
	}

	// Verify the seeded values: tiers own quotas/pricing; buckets are per tier.
	var ev struct {
		StartsAt time.Time
	}
	if err := seedDB.Raw(`SELECT starts_at FROM events WHERE id = ?`, seed.EventID).Scan(&ev).Error; err != nil {
		t.Fatalf("query event: %v", err)
	}
	if !ev.StartsAt.UTC().Equal(time.Date(2026, 7, 18, 23, 30, 0, 0, time.UTC)) {
		t.Fatalf("starts_at = %s, want 2026-07-18T23:30:00Z", ev.StartsAt.UTC())
	}
	var tiers []struct {
		Code        string
		PriceCents  int
		Capacity    int
		MaxPerOrder int
	}
	if err := seedDB.Raw(`SELECT code, price_cents, capacity, max_per_order FROM ticket_tiers ORDER BY sort_order`).Scan(&tiers).Error; err != nil {
		t.Fatalf("query tiers: %v", err)
	}
	want := []struct {
		code  string
		price int
		cap   int
		max   int
	}{
		{"VIP", 10000, 50, 6},
		{"FRONT_ROW", 5000, 100, 6},
		{"GA", 1000, 500, 6},
	}
	totalCap := 0
	for i, w := range want {
		if tiers[i].Code != w.code || tiers[i].PriceCents != w.price || tiers[i].Capacity != w.cap || tiers[i].MaxPerOrder != w.max {
			t.Fatalf("tier[%d] = %+v, want %+v", i, tiers[i], w)
		}
		totalCap += tiers[i].Capacity
	}
	if totalCap != 650 {
		t.Fatalf("sum tier capacities = %d, want 650", totalCap)
	}
	var bucketAgg struct {
		Count     int
		Capacity  int
		Remaining int
	}
	if err := seedDB.Raw(`SELECT count(*) AS count, COALESCE(SUM(capacity),0) AS capacity, COALESCE(SUM(remaining),0) AS remaining
		FROM inventory_buckets WHERE event_id = ?`, seed.EventID).Scan(&bucketAgg).Error; err != nil {
		t.Fatalf("query buckets: %v", err)
	}
	if bucketAgg.Count != 12 || bucketAgg.Capacity != 650 || bucketAgg.Remaining != 650 {
		t.Fatalf("buckets count/capacity/remaining = %d/%d/%d, want 12/650/650", bucketAgg.Count, bucketAgg.Capacity, bucketAgg.Remaining)
	}

	// Diverge from the baseline, then Reset must return to the exact baseline.
	if err := seedDB.Exec(`INSERT INTO users (display_name) VALUES ('Extra User')`).Error; err != nil {
		t.Fatalf("insert extra user: %v", err)
	}
	if got := count(t, "users"); got != 4 {
		t.Fatalf("users before reset = %d, want 4", got)
	}
	if err := seed.Reset(seedDB); err != nil {
		t.Fatalf("reset after extra: %v", err)
	}
	if got := count(t, "users"); got != 3 {
		t.Fatalf("users after reset = %d, want 3", got)
	}
	if got := count(t, "events"); got != 1 {
		t.Fatalf("events after reset = %d, want 1", got)
	}
	if got := count(t, "ticket_tiers"); got != 3 {
		t.Fatalf("tickets after reset = %d, want 3", got)
	}
}

func TestApplyAndResetErrorOnClosedDB(t *testing.T) {
	db, err := testsupport.OpenTestDBName("ticket_test_seed")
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
	if err := seed.Apply(db); err == nil {
		t.Fatalf("expected seed.Apply to fail on a closed connection")
	}
	if err := seed.Reset(db); err == nil {
		t.Fatalf("expected seed.Reset to fail on a closed connection")
	}
}
