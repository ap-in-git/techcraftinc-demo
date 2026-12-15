package testsupport

import (
	"testing"

	"ticketbooking/internal/seed"
)

func TestHelpersAgainstTestDatabase(t *testing.T) {
	t.Setenv("TEST_DATABASE_URL", "")
	db, err := OpenTestDB()
	if err != nil {
		t.Fatalf("OpenTestDB: %v (is the podman Postgres container running?)", err)
	}
	if err := Reset(db); err != nil {
		t.Fatalf("Reset: %v", err)
	}

	uid, err := CreateUser(db, "Helper User")
	if err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	if uid == "" {
		t.Fatalf("expected a user id")
	}

	if err := SetTierCapacities(db, 1, 1, 1); err != nil {
		t.Fatalf("SetTierCapacities: %v", err)
	}
	var remaining int
	if err := db.Raw(`SELECT COALESCE(SUM(remaining), 0) FROM inventory_buckets WHERE event_id = ?`, seed.EventID).Scan(&remaining).Error; err != nil {
		t.Fatalf("query remaining: %v", err)
	}
	if remaining != 3 {
		t.Fatalf("remaining = %d, want 3", remaining)
	}

	if n, err := InvariantViolations(db); err != nil || n != 0 {
		t.Fatalf("InvariantViolations = (%d, %v), want (0, nil)", n, err)
	}

	// Missing database name exercises openAndMigrate's error branch.
	if _, err := OpenTestDBName("definitely_missing_db_for_testsupport"); err == nil {
		t.Fatalf("expected OpenTestDBName to fail for a missing database")
	}

	// Closed connection exercises the error branches of the helpers.
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("sql db: %v", err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatalf("close: %v", err)
	}
	if _, err := CreateUser(db, "Closed"); err == nil {
		t.Fatalf("expected CreateUser to fail on a closed connection")
	}
	if err := SetTierCapacities(db, 1, 1, 1); err == nil {
		t.Fatalf("expected SetTierCapacities to fail on a closed connection")
	}
	if _, err := InvariantViolations(db); err == nil {
		t.Fatalf("expected InvariantViolations to fail on a closed connection")
	}
	if err := Reset(db); err == nil {
		t.Fatalf("expected Reset to fail on a closed connection")
	}
}
