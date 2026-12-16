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
	EventName  = "Midnight Sky Tour"
	EventVenue = "The Amphitheatrum"

	VIPTierID      = "30000000-0000-4000-8000-000000000001"
	FrontRowTierID = "30000000-0000-4000-8000-000000000002"
	GATierID       = "30000000-0000-4000-8000-000000000003"

	UserAvaID    = "20000000-0000-4000-8000-000000000001"
	UserKenjiID  = "20000000-0000-4000-8000-000000000002"
	UserZaneleID = "20000000-0000-4000-8000-000000000003"
)

func strPtr(s string) *string   { return &s }
func intPtr(n int) *int         { return &n }
func timePtr(t time.Time) *time.Time { return &t }

var venue = struct {
	name, city, country, countryCode, address string
	capacity                                  int
}{
	name:        "The Amphitheatrum",
	city:        "Rome",
	country:     "Italy",
	countryCode: "IT",
	address:     "Piazza del Colosseo, 1, 00184 Roma RM",
	capacity:    650,
}

func events() []models.Event {
	return []models.Event{
		{
			ID:               EventID,
			Slug:             "midnight-sky-tour",
			Name:             "Midnight Sky Tour",
			Artist:           "Celeste Vale",
			ArtistImage:      "/images/artist-celeste.jpg",
			Image:            "/images/midnight-sky.jpg",
			ImageAlt:         "Golden stage lights bursting over a packed concert crowd",
			Category:         "Pop",
			Tagline:          "An opening night of celestial pop and orchestral sweep.",
			ShortDescription: "Celeste Vale opens the 2027 season with a cinematic pop spectacle built for the Roman sky.",
			Description: models.JSONStringSlice{
				"The season opens under a canopy of gold as Celeste Vale brings the Midnight Sky Tour to the Amphitheatrum for one night only. Expect soaring vocals, a 24-piece string ensemble and a stage that turns the whole arena into a constellation.",
				"Built as a 360-degree concert, every seat has a clear view of the central stage. The evening moves from intimate piano ballads to widescreen anthems, closing with a city-wide light moment above the arches.",
			},
			Venue:            venue.name,
			VenueCity:        venue.city,
			VenueCountry:     venue.country,
			VenueCountryCode: venue.countryCode,
			VenueAddress:     venue.address,
			VenueCapacity:    intPtr(venue.capacity),
			DoorsOpen:        timePtr(time.Date(2027, 5, 15, 18, 0, 0, 0, time.UTC)),
			StartsAt:         time.Date(2027, 5, 15, 19, 30, 0, 0, time.UTC),
			Timezone:         "Europe/Rome",
			RuntimeMinutes:   intPtr(150),
			AgeRecommendation: "All ages · Under 14s accompanied by an adult",
			Highlights: models.JSONStringSlice{
				"24-piece string ensemble",
				"360° central stage",
				"Opening night of the 2027 season",
			},
			Featured:      true,
			FeaturedLine1: "Midnight",
			FeaturedLine2: "Sky Tour",
			Currency:      "USD",
		},
		{
			ID:               "10000000-0000-4000-8000-000000000002",
			Slug:             "echoes-of-empire",
			Name:             "Echoes of Empire",
			Artist:           "Aurelia",
			ArtistImage:      "/images/artist-aurelia.jpg",
			Image:            "/images/echoes-of-empire.jpg",
			ImageAlt:         "Warm amber stage lights over a sea of raised hands",
			Category:         "Rock",
			Tagline:          "Monumental anthems meet symphonic rock.",
			ShortDescription: "Aurelia fuse thunderous guitars, Roman horns and towering choruses inside the ancient walls.",
			Description: models.JSONStringSlice{
				"Aurelia return to Rome with a new live show that treats the amphitheatre as an instrument. Horns answer electric guitars across the arena while the three-tier colonnade is washed in firelight.",
				"Echoes of Empire spans the band's decade-long catalogue and previews their forthcoming record, with a second-act procession that moves through the audience before returning to the stage.",
			},
			Venue:            venue.name,
			VenueCity:        venue.city,
			VenueCountry:     venue.country,
			VenueCountryCode: venue.countryCode,
			VenueAddress:     venue.address,
			VenueCapacity:    intPtr(venue.capacity),
			DoorsOpen:        timePtr(time.Date(2027, 6, 12, 18, 15, 0, 0, time.UTC)),
			StartsAt:         time.Date(2027, 6, 12, 19, 45, 0, 0, time.UTC),
			Timezone:         "Europe/Rome",
			RuntimeMinutes:   intPtr(135),
			AgeRecommendation: "All ages · Under 14s accompanied by an adult",
			Highlights: models.JSONStringSlice{
				"Live brass & Roman horns",
				"Career-spanning setlist",
				"Arena-wide light choreography",
			},
			Currency: "USD",
		},
		{
			ID:               "10000000-0000-4000-8000-000000000003",
			Slug:             "nocturne-live",
			Name:             "Nocturne Live",
			Artist:           "Lumen Noire",
			ArtistImage:      "/images/artist-lumen.jpg",
			Image:            "/images/nocturne.jpg",
			ImageAlt:         "Crowd with hands raised under violet and white concert lights",
			Category:         "Electronic",
			Tagline:          "A midnight electronica ritual beneath the stars.",
			ShortDescription: "Lumen Noire turns the arena into a cathedral of light with a hypnotic modular live set.",
			Description: models.JSONStringSlice{
				"Lumen Noire's Nocturne Live is an hour and fifty minutes of slow-building electronic music, built on modular synths, a live string quartet and a light installation designed with the original amphitheatre as its canvas.",
				"The show is performed in the round with no interval. Arrive early for the twilight warm-up set from the terrace DJs as the sun sets over the outer arches.",
			},
			Venue:            venue.name,
			VenueCity:        venue.city,
			VenueCountry:     venue.country,
			VenueCountryCode: venue.countryCode,
			VenueAddress:     venue.address,
			VenueCapacity:    intPtr(venue.capacity),
			DoorsOpen:        timePtr(time.Date(2027, 7, 9, 18, 45, 0, 0, time.UTC)),
			StartsAt:         time.Date(2027, 7, 9, 20, 15, 0, 0, time.UTC),
			Timezone:         "Europe/Rome",
			RuntimeMinutes:   intPtr(120),
			AgeRecommendation: "14+ · Photographic lighting effects",
			Highlights: models.JSONStringSlice{
				"Live modular & analogue synthesis",
				"Terrace sunset warm-up",
				"Limited capacity in the round",
			},
			Currency: "USD",
		},
		{
			ID:               "10000000-0000-4000-8000-000000000004",
			Slug:             "fire-and-gold",
			Name:             "Fire & Gold",
			Artist:           "The Ember Choir",
			ArtistImage:      "/images/artist-ember.jpg",
			Image:            "/images/ember-choir.jpg",
			ImageAlt:         "Musicians performing under warm low stage lighting",
			Category:         "Folk",
			Tagline:          "Fireside harmonies on a monumental scale.",
			ShortDescription: "The Ember Choir bring their twelve-voice folk collective to Rome for a midsummer night of harmonies.",
			Description: models.JSONStringSlice{
				"Twelve voices, banjos, upright bass and hand-built cellos: The Ember Choir's Fire & Gold tour is a gathering as much as a concert. The set moves between unamplified acoustic circles and full-arena singalongs.",
				"Midsummer in Rome means a late sunset, so the performance begins in golden light and carries on as the stage lanterns take over. Every ticket includes access to the pre-show courtyard choir.",
			},
			Venue:            venue.name,
			VenueCity:        venue.city,
			VenueCountry:     venue.country,
			VenueCountryCode: venue.countryCode,
			VenueAddress:     venue.address,
			VenueCapacity:    intPtr(venue.capacity),
			DoorsOpen:        timePtr(time.Date(2027, 7, 24, 17, 30, 0, 0, time.UTC)),
			StartsAt:         time.Date(2027, 7, 24, 19, 0, 0, 0, time.UTC),
			Timezone:         "Europe/Rome",
			RuntimeMinutes:   intPtr(130),
			AgeRecommendation: "All ages · Family friendly",
			Highlights: models.JSONStringSlice{
				"Twelve-voice live choir",
				"Pre-show courtyard session",
				"Midsummer lantern finale",
			},
			Currency: "USD",
		},
		{
			ID:               "10000000-0000-4000-8000-000000000005",
			Slug:             "velvet-hours",
			Name:             "Velvet Hours",
			Artist:           "Marco Venn",
			ArtistImage:      "/images/artist-marco.jpg",
			Image:            "/images/solstice.jpg",
			ImageAlt:         "Silhouetted crowd raising hands under deep orange stage lighting",
			Category:         "Soul",
			Tagline:          "Slow-burning soul under a Roman moon.",
			ShortDescription: "Marco Venn distils late-night soul, velvet vocals and a nine-piece band into one sultry evening.",
			Description: models.JSONStringSlice{
				"Marco Venn's Velvet Hours is the season's most intimate night: a warm, brass-lit journey through soul, rhythm and blues. Backed by a nine-piece band, Venn trades the arena's scale for close-up storytelling and slow-burning grooves.",
				"The set winds down with an acoustic encore performed from the centre of the arena floor, surrounded by the audience and lit by a single hanging lantern.",
			},
			Venue:            venue.name,
			VenueCity:        venue.city,
			VenueCountry:     venue.country,
			VenueCountryCode: venue.countryCode,
			VenueAddress:     venue.address,
			VenueCapacity:    intPtr(venue.capacity),
			DoorsOpen:        timePtr(time.Date(2027, 8, 14, 18, 0, 0, 0, time.UTC)),
			StartsAt:         time.Date(2027, 8, 14, 19, 30, 0, 0, time.UTC),
			Timezone:         "Europe/Rome",
			RuntimeMinutes:   intPtr(125),
			AgeRecommendation: "All ages · Under 14s accompanied by an adult",
			Highlights: models.JSONStringSlice{
				"Nine-piece live band",
				"Acoustic in-the-round encore",
				"Late-night cocktail bars",
			},
			Currency: "USD",
		},
		{
			ID:               "10000000-0000-4000-8000-000000000006",
			Slug:             "la-notte-doro",
			Name:             "La Notte d’Oro",
			Artist:           "Orchestra Nova Roma",
			ArtistImage:      "/images/artist-orchestra.jpg",
			Image:            "/images/orchestra.jpg",
			ImageAlt:         "Concert stage silhouetted against a dramatic backlit screen",
			Category:         "Classical",
			Tagline:          "A golden night of cinematic classics.",
			ShortDescription: "Orchestra Nova Roma close the season with film scores, opera’s greatest hits and a full choir.",
			Description: models.JSONStringSlice{
				"The 2027 season closes in grand style as Orchestra Nova Roma performs iconic film scores and opera favourites beneath the illuminated arches. A 72-piece orchestra, full choir and soprano Lucía Ferrante fill the arena with sound.",
				"From Morricone to Puccini, La Notte d’Oro is a celebration of the music that made Rome a stage for the world. The evening finishes with a candlelit finale on the arena floor.",
			},
			Venue:            venue.name,
			VenueCity:        venue.city,
			VenueCountry:     venue.country,
			VenueCountryCode: venue.countryCode,
			VenueAddress:     venue.address,
			VenueCapacity:    intPtr(venue.capacity),
			DoorsOpen:        timePtr(time.Date(2027, 9, 18, 17, 15, 0, 0, time.UTC)),
			StartsAt:         time.Date(2027, 9, 18, 18, 30, 0, 0, time.UTC),
			Timezone:         "Europe/Rome",
			RuntimeMinutes:   intPtr(140),
			AgeRecommendation: "All ages · Family friendly",
			Highlights: models.JSONStringSlice{
				"72-piece orchestra & full choir",
				"Soprano Lucía Ferrante",
				"Candlelit season finale",
			},
			Currency: "USD",
		},
	}
}

// metadataColumns are the display columns updated on upsert (inventory and
// booking columns are intentionally excluded so existing bookings are unaffected).
var metadataColumns = []string{
	"name", "artist", "artist_image", "image", "image_alt", "category",
	"tagline", "short_description", "description", "venue", "venue_city",
	"venue_country", "venue_country_code", "venue_address", "venue_capacity",
	"doors_open", "starts_at", "timezone", "runtime_minutes", "age_recommendation",
	"highlights", "featured", "featured_line1", "featured_line2", "currency",
}

// Apply inserts (or refreshes metadata for) all events, three global ticket
// tiers and three mock users. It is idempotent: re-running updates only the
// display/editorial columns without touching inventory or booking data.
func Apply(db *gorm.DB) error {
	return db.Transaction(func(tx *gorm.DB) error {
		evs := events()
		if err := tx.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "id"}},
			DoUpdates: clause.AssignmentColumns(metadataColumns),
		}).Create(&evs).Error; err != nil {
			return fmt.Errorf("seed events: %w", err)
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
				ID: VIPTierID, Code: "VIP", Name: "VIP",
				PriceCents: 10000, Capacity: 50, MaxPerOrder: 6, SortOrder: 1,
			},
			{
				ID: FrontRowTierID, Code: "FRONT_ROW", Name: "Front Row",
				PriceCents: 5000, Capacity: 100, MaxPerOrder: 6, SortOrder: 2,
			},
			{
				ID: GATierID, Code: "GA", Name: "General Admission",
				PriceCents: 1000, Capacity: 500, MaxPerOrder: 6, SortOrder: 3,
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
		booking_allocations, inventory_buckets, outbox_events, payments, idempotency_keys,
		order_items, orders, ticket_tiers, events, users
		RESTART IDENTITY CASCADE`).Error
	if err != nil {
		return fmt.Errorf("truncate: %w", err)
	}
	return Apply(db)
}
