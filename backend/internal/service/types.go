package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"
)

// ErrorBody is the stable error payload returned by the API and stored in
// idempotency response snapshots.
type ErrorBody struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type ErrorEnvelope struct {
	Error ErrorBody `json:"error"`
}

// ErrNotFound is returned by read helpers when a record does not exist.
var ErrNotFound = errors.New("not found")

// apiOutcome is a ready-to-write HTTP status + JSON body.
type apiOutcome struct {
	status int
	body   []byte
}

func errOutcome(status int, code, message string) *apiOutcome {
	body, _ := json.Marshal(ErrorEnvelope{Error: ErrorBody{Code: code, Message: message}})
	return &apiOutcome{status: status, body: body}
}

// rollbackError carries a business outcome out of a GORM transaction so the
// transaction rolls back cleanly (inventory decrements, idempotency claim, etc.).
type rollbackError struct {
	outcome *apiOutcome
}

func (e *rollbackError) Error() string { return "business rollback" }

// errHoldExpired is an internal sentinel used when a hold expired between
// reserve and confirm; it triggers the compensation path.
var errHoldExpired = errors.New("hold expired")

// Pagination-free list helpers.

// CreateBookingInput is the request body for POST /api/bookings (reserve only).
type CreateBookingInput struct {
	EventID string      `json:"eventId"`
	Items   []ItemInput `json:"items"`
}

// PayBookingInput is the optional request body for
// POST /api/bookings/:id/payment.
type PayBookingInput struct {
	PaymentToken string `json:"paymentToken,omitempty"`
}

type ItemInput struct {
	TierID string `json:"tierId"`
	Qty    int    `json:"qty"`
}

type normalizedItem struct {
	TierID string `json:"tierId"`
	Qty    int    `json:"qty"`
}

type normalizedInput struct {
	EventID string           `json:"eventId"`
	Items   []normalizedItem `json:"items"`
}

// BookingResponse is the canonical booking view returned by all booking endpoints.
type BookingResponse struct {
	ID         string                `json:"id"`
	UserID     string                `json:"userId"`
	EventID    string                `json:"eventId"`
	Status     string                `json:"status"`
	TotalCents int                   `json:"totalCents"`
	Currency   string                `json:"currency"`
	ExpiresAt  time.Time             `json:"expiresAt"`
	PaidAt     *time.Time            `json:"paidAt,omitempty"`
	CreatedAt  time.Time             `json:"createdAt"`
	Items      []BookingItemResponse `json:"items"`
	Payment    *PaymentResponse      `json:"payment,omitempty"`
	PaymentURL string                `json:"paymentUrl,omitempty"`
}

type BookingItemResponse struct {
	TierID         string     `json:"tierId" gorm:"column:tier_id"`
	TierCode       string     `json:"tierCode" gorm:"column:tier_code"`
	TierName       string     `json:"tierName" gorm:"column:tier_name"`
	Qty            int        `json:"qty" gorm:"column:qty"`
	UnitPriceCents int        `json:"unitPriceCents" gorm:"column:unit_price_cents"`
	LineTotalCents int        `json:"lineTotalCents" gorm:"column:line_total_cents"`
	Status         string     `json:"status" gorm:"column:status"`
	ExpiresAt      *time.Time `json:"expiresAt,omitempty" gorm:"column:expires_at"`
}

type PaymentResponse struct {
	Status        string  `json:"status"`
	Provider      string  `json:"provider"`
	ProviderRef   *string `json:"providerRef,omitempty"`
	FailureReason *string `json:"failureReason,omitempty"`
}

// TierView / EventView are the catalog read models. Inventory lives on the
// event (capacity/remaining); tiers describe pricing and per-order limits.
type TierView struct {
	ID          string `json:"id"`
	Code        string `json:"code"`
	Name        string `json:"name"`
	PriceCents  int    `json:"priceCents"`
	Capacity    int    `json:"capacity"`
	Remaining   int    `json:"remaining"`
	MaxPerOrder int    `json:"maxPerOrder"`
	SoldOut     bool   `json:"soldOut"`
}

type EventView struct {
	ID               string     `json:"id"`
	Slug             string     `json:"slug"`
	Name             string     `json:"name"`
	Artist           string     `json:"artist"`
	ArtistImage      string     `json:"artistImage"`
	Image            string     `json:"image"`
	ImageAlt         string     `json:"imageAlt"`
	Category         string     `json:"category"`
	Tagline          string     `json:"tagline"`
	ShortDescription string     `json:"shortDescription"`
	Description      []string   `json:"description"`
	Venue            string     `json:"venue"`
	VenueCity        string     `json:"venueCity"`
	VenueCountry     string     `json:"venueCountry"`
	VenueCountryCode string     `json:"venueCountryCode"`
	VenueAddress     string     `json:"venueAddress"`
	VenueCapacity    *int       `json:"venueCapacity,omitempty"`
	DoorsOpen        *time.Time `json:"doorsOpen,omitempty"`
	StartsAt         time.Time  `json:"startsAt"`
	Timezone         string     `json:"timezone"`
	RuntimeMinutes   *int       `json:"runtimeMinutes,omitempty"`
	AgeRecommendation string    `json:"ageRecommendation"`
	Highlights       []string   `json:"highlights"`
	Featured         bool       `json:"featured"`
	FeaturedLine1    string     `json:"featuredLine1,omitempty"`
	FeaturedLine2    string     `json:"featuredLine2,omitempty"`
	Currency         string     `json:"currency"`
	Capacity         int        `json:"capacity"`
	Remaining        int        `json:"remaining"`
	SoldOut          bool       `json:"soldOut"`
	Tiers            []TierView `json:"tiers"`
}

// UserView is the mock-user picker model.
type UserView struct {
	ID          string  `json:"id"`
	DisplayName string  `json:"displayName"`
	Timezone    string  `json:"timezone"`
	CountryCode *string `json:"countryCode,omitempty"`
}

// PaymentSimulator abstracts the (simulated) payment provider so the booking
// flow stays identical whether the charge succeeds, fails or times out.
type PaymentSimulator interface {
	Charge(ctx context.Context, orderID string, amountCents int, token string) ChargeResult
}

type ChargeResult struct {
	Success       bool
	ProviderRef   string
	FailureReason string
}

// SimulatedPayment succeeds unless the token asks for a decline ("fail",
// "declined" or "failure"). ProviderRef is derived from the order id, making
// the charge idempotent per order.
type SimulatedPayment struct{}

func (SimulatedPayment) Charge(_ context.Context, orderID string, _ int, token string) ChargeResult {
	ref := "sim_" + orderID
	switch strings.ToLower(strings.TrimSpace(token)) {
	case "fail", "declined", "failure":
		return ChargeResult{Success: false, ProviderRef: ref, FailureReason: "Simulated card decline"}
	default:
		return ChargeResult{Success: true, ProviderRef: ref}
	}
}

// normalizeBookingInput validates the request shape and sorts items by tier id
// so multi-tier reservations always acquire row locks in the same order.
func isUUID(s string) bool {
	_, err := uuid.Parse(s)
	return err == nil
}

func normalizeBookingInput(in CreateBookingInput) (*normalizedInput, *apiOutcome) {
	eventID := strings.TrimSpace(in.EventID)
	if eventID == "" {
		return nil, errOutcome(400, "INVALID_REQUEST", "eventId is required.")
	}
	if !isUUID(eventID) {
		return nil, errOutcome(400, "INVALID_REQUEST", "eventId must be a valid UUID.")
	}
	if len(in.Items) == 0 {
		return nil, errOutcome(400, "INVALID_REQUEST", "At least one item is required.")
	}
	if len(in.Items) > 20 {
		return nil, errOutcome(400, "INVALID_REQUEST", "Too many line items in one booking.")
	}
	seen := make(map[string]struct{}, len(in.Items))
	items := make([]normalizedItem, 0, len(in.Items))
	for _, it := range in.Items {
		tierID := strings.TrimSpace(it.TierID)
		if tierID == "" {
			return nil, errOutcome(400, "INVALID_REQUEST", "Each item needs a tierId.")
		}
		if !isUUID(tierID) {
			return nil, errOutcome(400, "INVALID_REQUEST", "Each tierId must be a valid UUID.")
		}
		if it.Qty <= 0 {
			return nil, errOutcome(400, "INVALID_REQUEST", "Quantity must be a positive integer.")
		}
		if _, dup := seen[tierID]; dup {
			return nil, errOutcome(400, "INVALID_REQUEST", "Duplicate tierId in request — send one aggregated quantity per tier.")
		}
		seen[tierID] = struct{}{}
		items = append(items, normalizedItem{TierID: tierID, Qty: it.Qty})
	}
	// Deterministic order for lock acquisition and request hashing.
	for i := 1; i < len(items); i++ {
		for j := i; j > 0 && items[j].TierID < items[j-1].TierID; j-- {
			items[j], items[j-1] = items[j-1], items[j]
		}
	}
	return &normalizedInput{EventID: eventID, Items: items}, nil
}

// canonicalRequestHash hashes the normalized request so reusing an
// Idempotency-Key with a different payload is detectable.
func canonicalRequestHash(in *normalizedInput) string {
	// json.Marshal is deterministic for structs/slices in Go.
	b, _ := json.Marshal(in)
	var buf bytes.Buffer
	buf.Write(b)
	return sha256Hex(buf.Bytes())
}
