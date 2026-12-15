package seed

import (
	"fmt"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"ticketbooking/internal/models"
)

// Fixed IDs make demo requests, tests and docs reproducible.
const (
	EventID    = "10000000-0000-4000-8000-000000000001"
	EventSlug  = "midnight-sky-tour"
	EventName  = "Midnight Sky Tour — Live in Concert"
	EventVenue = "Summit Arena"

	VIPTierID      = "30000000-0000-4000-8000-000000000001"
	FrontRowTierID = "30000000-0000-4000-8000-000000000002"
	GATierID       = "30000000-0000-4000-8000-000000000003"

	UserAvaID    = "20000000-0000-4000-8000-000000000001"
	UserKenjiID  = "20000000-0000-4000-8000-000000000002"
	UserZaneleID = "20000000-0000-4000-8000-000000000003"
)

func strPtr(s string) *string { return &s }

// Apply inserts the baseline concert, three price tiers and three mock users.
// It is idempotent: existing rows with the same primary/unique keys are skipped.
func Apply(db *gorm.DB) error {
	return db.Transaction(func(tx *gorm.DB) error {
		event := models.Event{
			ID:       EventID,
			Slug:     EventSlug,
			Name:     EventName,
			Venue:    EventVenue,
			StartsAt: time.Date(2026, 7, 18, 23, 30, 0, 0, time.UTC),
			Timezone: "America/New_York",
			Currency: "USD",
		}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&event).Error; err != nil {
			return fmt.Errorf("seed event: %w", err)
		}

		users := []models.User{
			{ID: UserAvaID, DisplayName: "Ava Chen", Timezone: "America/New_York", CountryCode: strPtr("US")},
			{ID: UserKenjiID, DisplayName: "Kenji Sato", Timezone: "Asia/Tokyo", CountryCode: strPtr("JP")},
			{ID: UserZaneleID, DisplayName: "Zanele Dlamini", Timezone: "Africa/Johannesburg", CountryCode: strPtr("ZA")},
		}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&users).Error; err != nil {
			return fmt.Errorf("seed users: %w", err)
		}

		tiers := []models.TicketTier{
			{
				ID: VIPTierID, EventID: EventID, Code: "VIP", Name: "VIP",
				PriceCents: 10000, Capacity: 50, Remaining: 50, MaxPerOrder: 6, SortOrder: 1,
			},
			{
				ID: FrontRowTierID, EventID: EventID, Code: "FRONT_ROW", Name: "Front Row",
				PriceCents: 5000, Capacity: 100, Remaining: 100, MaxPerOrder: 6, SortOrder: 2,
			},
			{
				ID: GATierID, EventID: EventID, Code: "GA", Name: "General Admission",
				PriceCents: 1000, Capacity: 500, Remaining: 500, MaxPerOrder: 6, SortOrder: 3,
			},
		}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&tiers).Error; err != nil {
			return fmt.Errorf("seed ticket tiers: %w", err)
		}
		return nil
	})
}

// Reset truncates all application tables and re-applies the seed. Destructive;
// used by the `seed -reset` command and by tests.
func Reset(db *gorm.DB) error {
	err := db.Exec(`TRUNCATE TABLE
		outbox_events, payments, idempotency_keys, order_items, orders, ticket_tiers, events, users
		RESTART IDENTITY CASCADE`).Error
	if err != nil {
		return fmt.Errorf("truncate: %w", err)
	}
	return Apply(db)
}
