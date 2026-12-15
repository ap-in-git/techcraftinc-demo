package testsupport

import (
	"fmt"
	"os"

	"github.com/google/uuid"
	"gorm.io/gorm"

	"ticketbooking/internal/database"
	"ticketbooking/internal/seed"
)

const (
	DefaultTestDatabaseURL = "postgres://ticket:ticket_secret@localhost:5433/ticket_test?sslmode=disable"
	testDSNTemplate        = "postgres://ticket:ticket_secret@localhost:5433/%s?sslmode=disable"
)

// OpenTestDB connects to the test database and applies migrations.
func OpenTestDB() (*gorm.DB, error) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		dsn = DefaultTestDatabaseURL
	}
	return openAndMigrate(dsn)
}

// OpenTestDBName connects to a named database on the local podman Postgres
// instance (used so each Go test package gets an isolated database when
// `go test ./...` runs packages in parallel).
func OpenTestDBName(name string) (*gorm.DB, error) {
	return openAndMigrate(fmt.Sprintf(testDSNTemplate, name))
}

func openAndMigrate(dsn string) (*gorm.DB, error) {
	db, err := database.Connect(dsn)
	if err != nil {
		return nil, err
	}
	if err := database.Migrate(db); err != nil {
		return nil, err
	}
	return db, nil
}

// Reset cleanly resets the schema and reseeds baseline data.
func Reset(db *gorm.DB) error {
	return seed.Reset(db)
}

// CreateUser inserts a fresh mock user and returns its UUID.
func CreateUser(db *gorm.DB, name string) (string, error) {
	id := uuid.NewString()
	err := db.Exec(
		`INSERT INTO users (id, display_name, timezone, country_code) VALUES (?, ?, 'UTC', 'US')`,
		id, name,
	).Error
	if err != nil {
		return "", fmt.Errorf("create user: %w", err)
	}
	return id, nil
}

// SetEventCapacity sets the seeded event's capacity and remaining count
// (used by tests to create small contention pools).
func SetEventCapacity(db *gorm.DB, capacity int) error {
	return db.Exec(
		`UPDATE events SET capacity = ?, remaining = ? WHERE id = ?`,
		capacity, capacity, seed.EventID,
	).Error
}

// InvariantViolations returns the number of rows in event_invariant_violations.
func InvariantViolations(db *gorm.DB) (int, error) {
	var n int
	err := db.Raw(`SELECT count(*) FROM event_invariant_violations`).Scan(&n).Error
	return n, err
}
