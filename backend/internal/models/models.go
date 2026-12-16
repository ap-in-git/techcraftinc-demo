package models

import (
	"database/sql/driver"
	"encoding/json"
	"fmt"
	"time"
)

// JSONStringSlice is a []string that round-trips through JSONB in Postgres.
type JSONStringSlice []string

func (s JSONStringSlice) Value() (driver.Value, error) {
	if s == nil {
		return "[]", nil
	}
	b, err := json.Marshal([]string(s))
	if err != nil {
		return nil, err
	}
	return string(b), nil
}

func (s *JSONStringSlice) Scan(src any) error {
	if src == nil {
		*s = JSONStringSlice{}
		return nil
	}
	var data []byte
	switch v := src.(type) {
	case []byte:
		data = v
	case string:
		data = []byte(v)
	default:
		return fmt.Errorf("JSONStringSlice.Scan: unsupported type %T", src)
	}
	return json.Unmarshal(data, s)
}

// User is a mocked identity (no auth).
type User struct {
	ID          string    `gorm:"column:id;primaryKey" json:"id"`
	DisplayName string    `gorm:"column:display_name" json:"displayName"`
	Timezone    string    `gorm:"column:timezone" json:"timezone"`
	CountryCode *string   `gorm:"column:country_code" json:"countryCode,omitempty"`
	CreatedAt   time.Time `gorm:"column:created_at" json:"createdAt"`
}

func (User) TableName() string { return "users" }

type Event struct {
	ID               string          `gorm:"column:id;primaryKey" json:"id"`
	Slug             string          `gorm:"column:slug" json:"slug"`
	Name             string          `gorm:"column:name" json:"name"`
	Artist           string          `gorm:"column:artist" json:"artist"`
	ArtistImage      string          `gorm:"column:artist_image" json:"artistImage"`
	Image            string          `gorm:"column:image" json:"image"`
	ImageAlt         string          `gorm:"column:image_alt" json:"imageAlt"`
	Category         string          `gorm:"column:category" json:"category"`
	Tagline          string          `gorm:"column:tagline" json:"tagline"`
	ShortDescription string          `gorm:"column:short_description" json:"shortDescription"`
	Description      JSONStringSlice `gorm:"column:description;type:jsonb" json:"description"`
	Venue            string          `gorm:"column:venue" json:"venue"`
	VenueCity        string          `gorm:"column:venue_city" json:"venueCity"`
	VenueCountry     string          `gorm:"column:venue_country" json:"venueCountry"`
	VenueCountryCode string          `gorm:"column:venue_country_code" json:"venueCountryCode"`
	VenueAddress     string          `gorm:"column:venue_address" json:"venueAddress"`
	VenueCapacity    *int            `gorm:"column:venue_capacity" json:"venueCapacity,omitempty"`
	DoorsOpen        *time.Time      `gorm:"column:doors_open" json:"doorsOpen,omitempty"`
	StartsAt         time.Time       `gorm:"column:starts_at" json:"startsAt"`
	Timezone         string          `gorm:"column:timezone" json:"timezone"`
	RuntimeMinutes   *int            `gorm:"column:runtime_minutes" json:"runtimeMinutes,omitempty"`
	AgeRecommendation string         `gorm:"column:age_recommendation" json:"ageRecommendation"`
	Highlights       JSONStringSlice `gorm:"column:highlights;type:jsonb" json:"highlights"`
	Featured         bool            `gorm:"column:featured" json:"featured"`
	FeaturedLine1    string          `gorm:"column:featured_line1" json:"featuredLine1,omitempty"`
	FeaturedLine2    string          `gorm:"column:featured_line2" json:"featuredLine2,omitempty"`
	Currency         string          `gorm:"column:currency" json:"currency"`
	CreatedAt        time.Time       `gorm:"column:created_at" json:"createdAt"`
	UpdatedAt        time.Time       `gorm:"column:updated_at" json:"updatedAt"`
}

func (Event) TableName() string { return "events" }

type TicketTier struct {
	ID          string    `gorm:"column:id;primaryKey" json:"id"`
	Code        string    `gorm:"column:code" json:"code"`
	Name        string    `gorm:"column:name" json:"name"`
	PriceCents  int       `gorm:"column:price_cents" json:"priceCents"`
	Capacity    int       `gorm:"column:capacity" json:"capacity"`
	MaxPerOrder int       `gorm:"column:max_per_order" json:"maxPerOrder"`
	SortOrder   int16     `gorm:"column:sort_order" json:"sortOrder"`
	CreatedAt   time.Time `gorm:"column:created_at" json:"createdAt"`
	UpdatedAt   time.Time `gorm:"column:updated_at" json:"updatedAt"`
}

func (TicketTier) TableName() string { return "ticket_tiers" }

type Order struct {
	ID         string     `gorm:"column:id;primaryKey" json:"id"`
	UserID     string     `gorm:"column:user_id" json:"userId"`
	EventID    string     `gorm:"column:event_id" json:"eventId"`
	Status     string     `gorm:"column:status" json:"status"`
	TotalCents int        `gorm:"column:total_cents" json:"totalCents"`
	Currency   string     `gorm:"column:currency" json:"currency"`
	ExpiresAt  time.Time  `gorm:"column:expires_at" json:"expiresAt"`
	PaidAt     *time.Time `gorm:"column:paid_at" json:"paidAt,omitempty"`
	CreatedAt  time.Time  `gorm:"column:created_at" json:"createdAt"`
	UpdatedAt  time.Time  `gorm:"column:updated_at" json:"updatedAt"`
}

func (Order) TableName() string { return "orders" }

type OrderItem struct {
	ID             string     `gorm:"column:id;primaryKey" json:"id"`
	OrderID        string     `gorm:"column:order_id" json:"orderId"`
	TierID         string     `gorm:"column:tier_id" json:"tierId"`
	Qty            int        `gorm:"column:qty" json:"qty"`
	UnitPriceCents int        `gorm:"column:unit_price_cents" json:"unitPriceCents"`
	LineTotalCents int        `gorm:"column:line_total_cents;->" json:"lineTotalCents"`
	Status         string     `gorm:"column:status" json:"status"`
	ExpiresAt      *time.Time `gorm:"column:expires_at" json:"expiresAt,omitempty"`
	CreatedAt      time.Time  `gorm:"column:created_at" json:"createdAt"`
	UpdatedAt      time.Time  `gorm:"column:updated_at" json:"updatedAt"`
}

func (OrderItem) TableName() string { return "order_items" }

type IdempotencyKey struct {
	UserID         string    `gorm:"column:user_id;primaryKey" json:"userId"`
	Key            string    `gorm:"column:key;primaryKey" json:"key"`
	RequestHash    string    `gorm:"column:request_hash" json:"requestHash"`
	Status         string    `gorm:"column:status" json:"status"`
	OrderID        *string   `gorm:"column:order_id" json:"orderId,omitempty"`
	ResponseStatus *int      `gorm:"column:response_status" json:"responseStatus,omitempty"`
	ResponseBody   []byte    `gorm:"column:response_body" json:"-"`
	CreatedAt      time.Time `gorm:"column:created_at" json:"createdAt"`
	UpdatedAt      time.Time `gorm:"column:updated_at" json:"updatedAt"`
	ExpiresAt      time.Time `gorm:"column:expires_at" json:"expiresAt"`
}

func (IdempotencyKey) TableName() string { return "idempotency_keys" }

type Payment struct {
	ID                   string     `gorm:"column:id;primaryKey" json:"id"`
	OrderID              string     `gorm:"column:order_id" json:"orderId"`
	AmountCents          int        `gorm:"column:amount_cents" json:"amountCents"`
	Currency             string     `gorm:"column:currency" json:"currency"`
	Status               string     `gorm:"column:status" json:"status"`
	Provider             string     `gorm:"column:provider" json:"provider"`
	ProviderRef          *string    `gorm:"column:provider_ref" json:"providerRef,omitempty"`
	FailureReason        *string    `gorm:"column:failure_reason" json:"failureReason,omitempty"`
	ProcessingLeaseUntil *time.Time `gorm:"column:processing_lease_until" json:"processingLeaseUntil,omitempty"`
	CreatedAt            time.Time  `gorm:"column:created_at" json:"createdAt"`
	UpdatedAt            time.Time  `gorm:"column:updated_at" json:"updatedAt"`
}

func (Payment) TableName() string { return "payments" }

type OutboxEvent struct {
	ID            int64      `gorm:"column:id;primaryKey" json:"id"`
	AggregateType string     `gorm:"column:aggregate_type" json:"aggregateType"`
	AggregateID   string     `gorm:"column:aggregate_id" json:"aggregateId"`
	EventType     string     `gorm:"column:event_type" json:"eventType"`
	Payload       []byte     `gorm:"column:payload" json:"payload"`
	CreatedAt     time.Time  `gorm:"column:created_at" json:"createdAt"`
	AvailableAt   time.Time  `gorm:"column:available_at" json:"availableAt"`
	ProcessedAt   *time.Time `gorm:"column:processed_at" json:"processedAt,omitempty"`
	Attempts      int        `gorm:"column:attempts" json:"attempts"`
	LastError     *string    `gorm:"column:last_error" json:"lastError,omitempty"`
}

func (OutboxEvent) TableName() string { return "outbox_events" }
