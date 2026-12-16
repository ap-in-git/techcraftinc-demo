package database_test

import (
	"strings"
	"sync"
	"testing"

	"ticketbooking/internal/database"
)

// TestConnectInvalidDSN covers the connection-error path of Connect.
func TestConnectInvalidDSN(t *testing.T) {
	db, err := database.Connect("postgres://nobody:bad@localhost:1/nope?sslmode=disable&connect_timeout=1")
	if err == nil {
		t.Fatalf("expected Connect to fail for an unreachable database, got db=%v", db)
	}
	if !strings.Contains(err.Error(), "database") && !strings.Contains(err.Error(), "connect") {
		t.Logf("Connect error (informational): %v", err)
	}
}

// TestMigrateOnClosedDB covers the Migrate error path.
func TestMigrateOnClosedDB(t *testing.T) {
	db, err := database.Connect("postgres://ticket:ticket_secret@localhost:5433/ticket_test_db?sslmode=disable")
	if err != nil {
		t.Fatalf("connect: %v (is the podman Postgres container running?)", err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("sql db: %v", err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatalf("close: %v", err)
	}
	if err := database.Migrate(db); err == nil {
		t.Fatalf("expected Migrate to fail on a closed connection")
	}
}

// TestMigrateIsIdempotent verifies re-running Migrate over an already-migrated
// database is a no-op (covers the "already applied" branch).
func TestMigrateIsIdempotent(t *testing.T) {
	db, err := database.Connect("postgres://ticket:ticket_secret@localhost:5433/ticket_test_db?sslmode=disable")
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	if err := database.Migrate(db); err != nil {
		t.Fatalf("first migrate: %v", err)
	}
	if err := database.Migrate(db); err != nil {
		t.Fatalf("second migrate: %v", err)
	}
}

// Concurrent Migrate calls (simulating multiple API pods starting at once) are
// serialized by the migration advisory lock and must all succeed.
func TestMigrateConcurrentIsSafe(t *testing.T) {
	db, err := database.Connect("postgres://ticket:ticket_secret@localhost:5433/ticket_test_db?sslmode=disable")
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	const workers = 4
	var wg sync.WaitGroup
	errs := make(chan error, workers)
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			errs <- database.Migrate(db)
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatalf("concurrent Migrate: %v", err)
		}
	}
}
