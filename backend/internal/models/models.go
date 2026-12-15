package models

import "time"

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
	ID        string    `gorm:"column:id;primaryKey" json:"id"`
	Slug      string    `gorm:"column:slug" json:"slug"`
	Name      string    `gorm:"column:name" json:"name"`
	Venue     string    `gorm:"column:venue" json:"venue"`
	StartsAt  time.Time `gorm:"column:starts_at" json:"startsAt"`
	Timezone  string    `gorm:"column:timezone" json:"timezone"`
	Currency  string    `gorm:"column:currency" json:"currency"`
	CreatedAt time.Time `gorm:"column:created_at" json:"createdAt"`
}

func (Event) TableName() string { return "events" }

type TicketTier struct {
	ID          string    `gorm:"column:id;primaryKey" json:"id"`
	EventID     string    `gorm:"column:event_id" json:"eventId"`
	Code        string    `gorm:"column:code" json:"code"`
	Name        string    `gorm:"column:name" json:"name"`
	PriceCents  int       `gorm:"column:price_cents" json:"priceCents"`
	Capacity    int       `gorm:"column:capacity" json:"capacity"`
	Remaining   int       `gorm:"column:remaining" json:"remaining"`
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
	ID            string    `gorm:"column:id;primaryKey" json:"id"`
	OrderID       string    `gorm:"column:order_id" json:"orderId"`
	AmountCents   int       `gorm:"column:amount_cents" json:"amountCents"`
	Currency      string    `gorm:"column:currency" json:"currency"`
	Status        string    `gorm:"column:status" json:"status"`
	Provider      string    `gorm:"column:provider" json:"provider"`
	ProviderRef   *string   `gorm:"column:provider_ref" json:"providerRef,omitempty"`
	FailureReason *string   `gorm:"column:failure_reason" json:"failureReason,omitempty"`
	CreatedAt     time.Time `gorm:"column:created_at" json:"createdAt"`
	UpdatedAt     time.Time `gorm:"column:updated_at" json:"updatedAt"`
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
