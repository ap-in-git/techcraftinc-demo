package service

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/rand/v2"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"go.uber.org/zap"
	"gorm.io/gorm"

	applogger "ticketbooking/internal/logger"
	"ticketbooking/internal/models"
)

const (
	holdTTL = `interval '10 minutes'`
)

// Service contains the transactional booking logic.
type Service struct {
	db     *gorm.DB
	pay    PaymentSimulator
	logger *zap.Logger
	// pollTimeout bounds how long a duplicate request waits for the first
	// in-flight request (same idempotency key) or a concurrent payment attempt
	// on the same booking to finish.
	pollTimeout  time.Duration
	pollInterval time.Duration
}

// New builds a Service. When a *zap.Logger is supplied, lifecycle events are
// logged through it (request-scoped loggers stored in ctx are preferred).
func New(db *gorm.DB, loggers ...*zap.Logger) *Service {
	lg := zap.NewNop()
	if len(loggers) > 0 && loggers[0] != nil {
		lg = loggers[0]
	}
	return &Service{
		db:           db,
		pay:          SimulatedPayment{},
		logger:       lg,
		pollTimeout:  1500 * time.Millisecond,
		pollInterval: 30 * time.Millisecond,
	}
}

// logFor returns the request-scoped logger when present in ctx, otherwise the
// service logger.
func (s *Service) logFor(ctx context.Context) *zap.Logger {
	return applogger.FromContext(ctx, s.logger)
}

func sha256Hex(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

type reservationLine struct {
	TierID         string
	TierCode       string
	TierName       string
	Qty            int
	UnitPriceCents int
}

type reservation struct {
	OrderID    string
	UserID     string
	EventID    string
	TotalCents int
	ExpiresAt  time.Time
	Lines      []reservationLine
}

// CreateBooking reserves tickets for a booking attempt and returns a
// PENDING_PAYMENT booking with HELD items and a paymentUrl. No payment is
// charged here — the client calls POST /api/bookings/:id/payment next.
func (s *Service) CreateBooking(ctx context.Context, userID, idemKey string, in CreateBookingInput) (int, []byte, error) {
	userID = strings.TrimSpace(userID)
	idemKey = strings.TrimSpace(idemKey)

	if userID == "" {
		o := errOutcome(400, "USER_REQUIRED", "X-User-Id header is required (mock identity).")
		return o.status, o.body, nil
	}
	if !isUUID(userID) {
		o := errOutcome(400, "INVALID_USER_ID", "X-User-Id must be a valid UUID.")
		return o.status, o.body, nil
	}
	if idemKey == "" {
		o := errOutcome(400, "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key header is required.")
		return o.status, o.body, nil
	}
	if len(idemKey) > 128 {
		o := errOutcome(400, "INVALID_IDEMPOTENCY_KEY", "Idempotency-Key must be at most 128 characters.")
		return o.status, o.body, nil
	}

	norm, bad := normalizeBookingInput(in)
	if bad != nil {
		return bad.status, bad.body, nil
	}
	reqHash := canonicalRequestHash(norm)

	// One round trip checks both user existence and any existing idempotency
	// row. Replays/in-flight duplicates are handled before the sold-out fast
	// path so retries keep returning their original 201 even after sell-out.
	userExists, existingOutcome, existingInProgress, foundExisting, err := s.checkUserAndIdempotency(ctx, userID, idemKey, reqHash)
	if err != nil {
		return 0, nil, err
	}
	if !userExists {
		o := errOutcome(404, "USER_NOT_FOUND", "Unknown mock user.")
		return o.status, o.body, nil
	}
	if foundExisting {
		if !existingInProgress {
			if existingOutcome.status == http.StatusCreated {
				s.logFor(ctx).Info("idempotency replay",
					zap.String("user_id", userID),
					zap.String("idempotency_key", idemKey),
					zap.Int("status", existingOutcome.status),
				)
			}
			return existingOutcome.status, existingOutcome.body, nil
		}
	} else {
		// Read-only sold-out precheck. Most requests during a sell-out storm
		// fail here with a few plain SELECTs — no transaction, no writes, no
		// bucket lock contention or rollback work.
		preOutcome, err := s.precheckReservation(ctx, userID, norm)
		if err != nil {
			return 0, nil, err
		}
		if preOutcome != nil {
			return preOutcome.status, preOutcome.body, nil
		}
	}

	// Claim the idempotency key and reserve inventory in one short tx. If a
	// concurrent request with the same key is still running, poll briefly for
	// its stored snapshot instead of double-reserving.
	var outcome *apiOutcome
	deadline := time.Now().Add(s.pollTimeout)
	for {
		var inProgress bool
		var err error
		outcome, _, inProgress, err = s.reserve(ctx, userID, idemKey, reqHash, norm)
		if err != nil {
			return 0, nil, err
		}
		if !inProgress {
			break
		}
		if time.Now().After(deadline) {
			s.logFor(ctx).Warn("idempotency key still in progress",
				zap.String("user_id", userID),
				zap.String("idempotency_key", idemKey),
			)
			o := errOutcome(409, "IDEMPOTENCY_IN_PROGRESS", "A request with this Idempotency-Key is still processing. Retry shortly.")
			return o.status, o.body, nil
		}
		select {
		case <-ctx.Done():
			return 0, nil, ctx.Err()
		case <-time.After(s.pollInterval):
		}
	}
	return outcome.status, outcome.body, nil
}

// checkUserAndIdempotency performs a single round trip that checks whether the
// mock user exists and whether there is an existing idempotency row for
// (userID, key). It returns found=true when a row exists; inProgress=true means
// the first request is still running or has no stored snapshot yet.
func (s *Service) checkUserAndIdempotency(ctx context.Context, userID, key, reqHash string) (userExists bool, outcome *apiOutcome, inProgress bool, found bool, err error) {
	var (
		reqHashNS    sql.NullString
		statusNS     sql.NullString
		respStatusNS sql.NullInt64
		respBodyNS   sql.NullString
	)
	row := s.db.WithContext(ctx).Raw(
		`SELECT EXISTS (SELECT 1 FROM users WHERE id = ?) AS user_exists,
		        ik.request_hash, ik.status, ik.response_status,
		        COALESCE(ik.response_body::text, '')
		 FROM (SELECT 1) singleton
		 LEFT JOIN idempotency_keys ik ON ik.user_id = ? AND ik.key = ? AND ik.expires_at > now()`,
		userID, userID, key,
	).Row()
	if err := row.Scan(&userExists, &reqHashNS, &statusNS, &respStatusNS, &respBodyNS); err != nil {
		return false, nil, false, false, fmt.Errorf("lookup user/idempotency key: %w", err)
	}
	if !userExists {
		return false, nil, false, false, nil
	}
	if !reqHashNS.Valid {
		return true, nil, false, false, nil
	}
	if reqHashNS.String != reqHash {
		s.logFor(ctx).Warn("idempotency key reused with different payload",
			zap.String("user_id", userID),
			zap.String("idempotency_key", key),
		)
		return true, errOutcome(422, "IDEMPOTENCY_KEY_REUSED", "Idempotency-Key was already used with a different request payload."), false, true, nil
	}
	if statusNS.String == "COMPLETED" && respStatusNS.Valid && respBodyNS.String != "" {
		return true, &apiOutcome{status: int(respStatusNS.Int64), body: []byte(respBodyNS.String)}, false, true, nil
	}
	return true, nil, true, true, nil
}

// precheckReservation validates the request against current catalog/availability
// without opening a transaction or writing anything. A nil outcome means the
// request may be possible and should proceed to the transactional reserve path;
// any non-nil outcome is a final response (404/400/409). Correctness is still
// enforced inside reserve with conditional bucket updates.
func (s *Service) precheckReservation(ctx context.Context, userID string, in *normalizedInput) (*apiOutcome, error) {
	db := s.db.WithContext(ctx)
	q, biz, err := s.buildReservationQuote(ctx, db, userID, in)
	if err != nil || biz != nil {
		return biz, err
	}
	if !q.availabilityOK {
		s.logSoldOut(ctx, userID, in.EventID, q.totalQty, len(q.lines))
		return errOutcome(409, "SOLD_OUT", "Not enough tickets remaining."), nil
	}
	return nil, nil
}

func (s *Service) logSoldOut(ctx context.Context, userID, eventID string, totalQty, lineItems int) {
	s.logFor(ctx).Warn("booking rejected: sold out",
		zap.String("user_id", userID),
		zap.String("event_id", eventID),
		zap.Int("requested_qty", totalQty),
		zap.Int("line_items", lineItems),
	)
}

// reserve runs Tx1: idempotency insert-or-read, then atomic event decrement +
// order, payment and HELD item inserts, and finally stores the 201 response
// snapshot (PENDING_PAYMENT) under the creation idempotency key.
func (s *Service) reserve(ctx context.Context, userID, key, reqHash string, in *normalizedInput) (*apiOutcome, *reservation, bool, error) {
	var outcome *apiOutcome
	var res *reservation
	inProgress := false

	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		ins := tx.Exec(
			`INSERT INTO idempotency_keys (user_id, key, request_hash, status, expires_at)
			 VALUES (?, ?, ?, 'IN_PROGRESS', now() + interval '24 hours')
			 ON CONFLICT (user_id, key) DO UPDATE
			 SET request_hash = EXCLUDED.request_hash,
			     status = 'IN_PROGRESS',
			     order_id = NULL,
			     response_status = NULL,
			     response_body = NULL,
			     created_at = now(),
			     updated_at = now(),
			     expires_at = now() + interval '24 hours'
			 WHERE idempotency_keys.expires_at <= now()`,
			userID, key, reqHash,
		)
		if ins.Error != nil {
			return ins.Error
		}
		if ins.RowsAffected == 0 {
			var existing struct {
				RequestHash    string
				Status         string
				ResponseStatus *int
				ResponseBody   string
			}
			row := tx.Raw(
				`SELECT request_hash, status, response_status, COALESCE(response_body::text, '')
				 FROM idempotency_keys WHERE user_id = ? AND key = ?`,
				userID, key,
			).Row()
			if err := row.Scan(&existing.RequestHash, &existing.Status, &existing.ResponseStatus, &existing.ResponseBody); err != nil {
				return err
			}
			if existing.RequestHash != reqHash {
				s.logFor(ctx).Warn("idempotency key reused with different payload",
					zap.String("user_id", userID),
					zap.String("idempotency_key", key),
				)
				return &rollbackError{errOutcome(422, "IDEMPOTENCY_KEY_REUSED", "Idempotency-Key was already used with a different request payload.")}
			}
			if existing.Status == "COMPLETED" && existing.ResponseStatus != nil && existing.ResponseBody != "" {
				outcome = &apiOutcome{status: *existing.ResponseStatus, body: []byte(existing.ResponseBody)}
				return nil
			}
			inProgress = true
			return nil
		}

		r, biz, err := s.reserveInventory(ctx, tx, userID, in)
		if err != nil {
			return err
		}
		if biz != nil {
			return &rollbackError{biz}
		}
		if err := tx.Exec(
			`UPDATE idempotency_keys SET order_id = ?, updated_at = now() WHERE user_id = ? AND key = ?`,
			r.OrderID, userID, key,
		).Error; err != nil {
			return err
		}

		// Build and store the reservation response snapshot atomically.
		resp, err := loadBooking(tx, r.OrderID)
		if err != nil {
			return err
		}
		body, err := json.Marshal(resp)
		if err != nil {
			return err
		}
		if err := completeIdempotency(tx, userID, key, http.StatusCreated, body); err != nil {
			return err
		}
		res = r
		outcome = &apiOutcome{status: http.StatusCreated, body: body}
		return nil
	})
	if err != nil {
		var re *rollbackError
		if errors.As(err, &re) {
			return re.outcome, nil, false, nil
		}
		return nil, nil, false, fmt.Errorf("reserve: %w", err)
	}

	if inProgress {
		s.logFor(ctx).Debug("idempotency key in progress; polling",
			zap.String("user_id", userID),
			zap.String("idempotency_key", key),
		)
		return nil, nil, true, nil
	}
	if res != nil {
		s.logFor(ctx).Info("booking reserved",
			zap.String("order_id", res.OrderID),
			zap.String("user_id", res.UserID),
			zap.String("event_id", res.EventID),
			zap.String("idempotency_key", key),
			zap.Int("total_cents", res.TotalCents),
			zap.Int("line_items", len(res.Lines)),
			zap.Time("hold_expires_at", res.ExpiresAt.UTC()),
			zap.String("order_status", "PENDING_PAYMENT"),
		)
	} else if outcome != nil && outcome.status == http.StatusCreated {
		s.logFor(ctx).Info("idempotency replay",
			zap.String("user_id", userID),
			zap.String("idempotency_key", key),
			zap.Int("status", outcome.status),
		)
	}
	return outcome, res, false, nil
}

// reserveInventory validates the event/tiers, inserts the PENDING_PAYMENT
// order, PENDING payment and HELD items, and allocates each item's quantity
// from the event×tier inventory buckets (spreading concurrent bookings).
func (s *Service) reserveInventory(ctx context.Context, tx *gorm.DB, userID string, in *normalizedInput) (*reservation, *apiOutcome, error) {
	q, biz, err := s.buildReservationQuote(ctx, tx, userID, in)
	if err != nil || biz != nil {
		return nil, biz, err
	}

	// In-transaction availability check before inserting order/payment/items.
	// Under concurrent sell-out waves this avoids row inserts and rollback
	// work for requests that cannot possibly be satisfied.
	if !q.availabilityOK {
		s.logSoldOut(ctx, userID, in.EventID, q.totalQty, len(q.lines))
		return nil, errOutcome(409, "SOLD_OUT", "Not enough tickets remaining."), nil
	}

	// Expiry comes from the DB clock, never the Go process clock.
	var expiresAt time.Time
	if err := tx.Raw(`SELECT now() + ` + holdTTL).Scan(&expiresAt).Error; err != nil {
		return nil, nil, err
	}

	orderID := uuid.NewString()
	if err := tx.Exec(
		`INSERT INTO orders (id, user_id, event_id, status, total_cents, currency, expires_at)
		 VALUES (?, ?, ?, 'PENDING_PAYMENT', ?, 'USD', ?)`,
		orderID, userID, in.EventID, q.total, expiresAt,
	).Error; err != nil {
		return nil, nil, err
	}
	if err := tx.Exec(
		`INSERT INTO payments (id, order_id, amount_cents, currency, status, provider)
		 VALUES (?, ?, ?, 'USD', 'PENDING', 'simulated')`,
		uuid.NewString(), orderID, q.total,
	).Error; err != nil {
		return nil, nil, err
	}

	// Each line gets its own bucket allocation. If any line cannot be
	// satisfied, the whole reservation transaction rolls back (no partial
	// bucket decrements, order, payment or items).
	for _, l := range q.lines {
		itemID := uuid.NewString()
		if err := tx.Exec(
			`INSERT INTO order_items (id, order_id, tier_id, qty, unit_price_cents, status, expires_at)
			 VALUES (?, ?, ?, ?, ?, 'HELD', ?)`,
			itemID, orderID, l.TierID, l.Qty, l.UnitPriceCents, expiresAt,
		).Error; err != nil {
			return nil, nil, err
		}
		if err := s.allocateItemInventory(ctx, tx, q.event.ID, l.TierID, itemID, l.Qty); err != nil {
			if errors.Is(err, errSoldOut) {
				s.logSoldOut(ctx, userID, in.EventID, q.totalQty, len(q.lines))
				return nil, errOutcome(409, "SOLD_OUT", "Not enough tickets remaining."), nil
			}
			return nil, nil, err
		}
	}

	return &reservation{
		OrderID:    orderID,
		UserID:     userID,
		EventID:    in.EventID,
		TotalCents: q.total,
		ExpiresAt:  expiresAt,
		Lines:      q.lines,
	}, nil, nil
}

type reservationQuote struct {
	event          models.Event
	lines          []reservationLine
	total          int
	totalQty       int
	availabilityOK bool
}

type quoteRow struct {
	EventID       string         `gorm:"column:event_id"`
	EventSlug     string         `gorm:"column:event_slug"`
	EventName     string         `gorm:"column:event_name"`
	EventVenue    string         `gorm:"column:event_venue"`
	EventStartsAt time.Time      `gorm:"column:event_starts_at"`
	EventTZ       string         `gorm:"column:event_timezone"`
	EventCurrency string         `gorm:"column:event_currency"`
	EventCreated  time.Time      `gorm:"column:event_created_at"`
	EventUpdated  time.Time      `gorm:"column:event_updated_at"`
	TierID        sql.NullString `gorm:"column:tier_id"`
	TierCode      sql.NullString `gorm:"column:tier_code"`
	TierName      sql.NullString `gorm:"column:tier_name"`
	PriceCents    sql.NullInt64  `gorm:"column:price_cents"`
	MaxPerOrder   sql.NullInt64  `gorm:"column:max_per_order"`
	SortOrder     sql.NullInt64  `gorm:"column:sort_order"`
	Capacity      sql.NullInt64  `gorm:"column:capacity"`
	Remaining     int64          `gorm:"column:remaining"`
}

// buildReservationQuote validates the event, tiers and per-order quantity
// limits and computes the server-side price total. In a single query it also
// reads current per-tier availability (SUM of bucket remaining), so the
// sold-out fast path is only two round trips total: user/idempotency + this
// catalog/availability query.
func (s *Service) buildReservationQuote(ctx context.Context, db *gorm.DB, userID string, in *normalizedInput) (*reservationQuote, *apiOutcome, error) {
	ids := make([]string, len(in.Items))
	for i, it := range in.Items {
		ids[i] = it.TierID
	}
	var rows []quoteRow
	if err := db.Raw(
		`SELECT e.id AS event_id, e.slug AS event_slug, e.name AS event_name,
		        e.venue AS event_venue, e.starts_at AS event_starts_at,
		        e.timezone AS event_timezone, e.currency AS event_currency,
		        e.created_at AS event_created_at, e.updated_at AS event_updated_at,
		        t.id AS tier_id, t.code AS tier_code, t.name AS tier_name,
		        t.price_cents, t.max_per_order, t.sort_order, t.capacity,
		        COALESCE(b.remaining, 0)::bigint AS remaining
		 FROM events e
		 LEFT JOIN ticket_tiers t ON t.id IN ?
		 LEFT JOIN (
		   SELECT tier_id, SUM(remaining) AS remaining
		   FROM inventory_buckets
		   WHERE event_id = ?
		   GROUP BY tier_id
		 ) b ON b.tier_id = t.id
		 WHERE e.id = ?`,
		ids, in.EventID, in.EventID,
	).Scan(&rows).Error; err != nil {
		return nil, nil, err
	}
	if len(rows) == 0 || rows[0].EventID == "" {
		s.logFor(ctx).Warn("booking rejected: event not found",
			zap.String("user_id", userID),
			zap.String("event_id", in.EventID),
		)
		return nil, errOutcome(404, "EVENT_NOT_FOUND", "Event not found."), nil
	}

	r0 := rows[0]
	ev := models.Event{
		ID:        r0.EventID,
		Slug:      r0.EventSlug,
		Name:      r0.EventName,
		Venue:     r0.EventVenue,
		StartsAt:  r0.EventStartsAt,
		Timezone:  r0.EventTZ,
		Currency:  r0.EventCurrency,
		CreatedAt: r0.EventCreated,
		UpdatedAt: r0.EventUpdated,
	}
	type tierInfo struct {
		code, name string
		price, max int
		remaining  int64
	}
	tiers := make(map[string]tierInfo, len(ids))
	for _, row := range rows {
		if !row.TierID.Valid {
			continue
		}
		tiers[row.TierID.String] = tierInfo{
			code:      row.TierCode.String,
			name:      row.TierName.String,
			price:     int(row.PriceCents.Int64),
			max:       int(row.MaxPerOrder.Int64),
			remaining: row.Remaining,
		}
	}
	if len(tiers) != len(ids) {
		s.logFor(ctx).Warn("booking rejected: tier not found",
			zap.String("user_id", userID),
			zap.String("event_id", in.EventID),
		)
		return nil, errOutcome(400, "INVALID_TIER", "One or more ticket tiers were not found."), nil
	}

	lines := make([]reservationLine, 0, len(in.Items))
	total := 0
	totalQty := 0
	availabilityOK := true
	for _, it := range in.Items {
		t := tiers[it.TierID]
		if it.Qty > t.max {
			s.logFor(ctx).Warn("booking rejected: quantity exceeds per-order limit",
				zap.String("user_id", userID),
				zap.String("event_id", in.EventID),
				zap.String("tier_code", t.code),
				zap.String("tier_id", it.TierID),
				zap.Int("requested_qty", it.Qty),
				zap.Int("max_per_order", t.max),
			)
			return nil, errOutcome(400, "QUANTITY_LIMIT_EXCEEDED",
				fmt.Sprintf("At most %d tickets per order for %s.", t.max, t.name)), nil
		}
		if t.remaining < int64(it.Qty) {
			availabilityOK = false
		}
		lines = append(lines, reservationLine{
			TierID:         it.TierID,
			TierCode:       t.code,
			TierName:       t.name,
			Qty:            it.Qty,
			UnitPriceCents: t.price,
		})
		total += it.Qty * t.price
		totalQty += it.Qty
	}
	return &reservationQuote{
		event:          ev,
		lines:          lines,
		total:          total,
		totalQty:       totalQty,
		availabilityOK: availabilityOK,
	}, nil, nil
}

// ============================================================================
// Payment step
// ============================================================================

var (
	errHoldExpiredBeforePayment = errors.New("hold expired before payment")
	// errPaymentClaimLost means the payment row is no longer PROCESSING —
	// another path (typically the hold reaper) already resolved this booking.
	errPaymentClaimLost = errors.New("payment claim lost")
)

// PayBooking attempts payment for a reserved booking
// (POST /api/bookings/:id/payment). It is idempotent by booking state:
//
//	PENDING_PAYMENT + claim won  -> charge outside tx -> confirm (200) | decline (402) | expiry (410)
//	PAID (already)               -> 200 same booking, no second charge
//	PAYMENT_FAILED               -> 402 replay
//	EXPIRED                      -> 410
//	another request is PROCESSING -> poll briefly, then 409 PAYMENT_IN_PROGRESS
func (s *Service) PayBooking(ctx context.Context, userID, bookingID string, in PayBookingInput) (int, []byte, error) {
	userID = strings.TrimSpace(userID)
	bookingID = strings.TrimSpace(bookingID)

	if userID == "" {
		o := errOutcome(400, "USER_REQUIRED", "X-User-Id header is required (mock identity).")
		return o.status, o.body, nil
	}
	if !isUUID(userID) {
		o := errOutcome(400, "INVALID_USER_ID", "X-User-Id must be a valid UUID.")
		return o.status, o.body, nil
	}
	if !isUUID(bookingID) {
		o := errOutcome(404, "BOOKING_NOT_FOUND", "Booking not found.")
		return o.status, o.body, nil
	}

	var order models.Order
	if err := s.db.WithContext(ctx).Where("id = ?", bookingID).First(&order).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			o := errOutcome(404, "BOOKING_NOT_FOUND", "Booking not found.")
			return o.status, o.body, nil
		}
		return 0, nil, fmt.Errorf("load booking: %w", err)
	}
	if order.UserID != userID {
		o := errOutcome(403, "FORBIDDEN", "Booking belongs to another user.")
		return o.status, o.body, nil
	}

	switch order.Status {
	case "PENDING_PAYMENT":
		// continue to claim + charge below
	case "PAID":
		return s.bookingOutcome(ctx, bookingID, http.StatusOK)
	case "PAYMENT_FAILED":
		o := errOutcome(402, "PAYMENT_FAILED", "Payment was declined (simulated).")
		return o.status, o.body, nil
	case "EXPIRED":
		o := errOutcome(410, "HOLD_EXPIRED", "Your reservation expired before payment was completed.")
		return o.status, o.body, nil
	default:
		o := errOutcome(409, "BOOKING_NOT_PAYABLE", "Booking can no longer be paid.")
		return o.status, o.body, nil
	}

	claimed, err := s.claimPayment(ctx, bookingID)
	if errors.Is(err, errHoldExpiredBeforePayment) {
		s.logFor(ctx).Warn("hold expired before payment; releasing reservation",
			zap.String("order_id", order.ID),
			zap.String("user_id", order.UserID),
		)
		return s.expireUnpaidBooking(ctx, order)
	}
	if err != nil {
		return 0, nil, err
	}
	if !claimed {
		// Another payment request owns (or just finished) this booking.
		return s.waitForPaymentResolution(ctx, bookingID)
	}

	// Charge outside the transaction (simulated; idempotent providerRef).
	charge := s.pay.Charge(ctx, order.ID, order.TotalCents, in.PaymentToken)
	if !charge.Success {
		status, body, err := s.failPayment(ctx, order, charge)
		if errors.Is(err, errPaymentClaimLost) {
			return s.resolveLostPaymentClaim(ctx, order.ID)
		}
		return status, body, err
	}
	status, body, err := s.confirmPayment(ctx, order, charge)
	if errors.Is(err, errPaymentClaimLost) {
		return s.resolveLostPaymentClaim(ctx, order.ID)
	}
	return status, body, err
}

// resolveLostPaymentClaim returns the current booking outcome after a payment
// handler discovers that another path (e.g. the hold reaper) already resolved
// the booking while the simulated charge was in flight.
func (s *Service) resolveLostPaymentClaim(ctx context.Context, bookingID string) (int, []byte, error) {
	var status string
	if err := s.db.WithContext(ctx).Raw(`SELECT status FROM orders WHERE id = ?`, bookingID).Scan(&status).Error; err != nil {
		return 0, nil, fmt.Errorf("load booking status: %w", err)
	}
	switch status {
	case "PAID":
		return s.bookingOutcome(ctx, bookingID, http.StatusOK)
	case "PAYMENT_FAILED":
		o := errOutcome(402, "PAYMENT_FAILED", "Payment was declined (simulated).")
		return o.status, o.body, nil
	case "EXPIRED":
		o := errOutcome(410, "HOLD_EXPIRED", "Your reservation expired before payment was completed.")
		return o.status, o.body, nil
	case "CANCELLED":
		o := errOutcome(409, "BOOKING_NOT_PAYABLE", "Booking can no longer be paid.")
		return o.status, o.body, nil
	default:
		// Another payment attempt may still be finishing; poll for its outcome.
		return s.waitForPaymentResolution(ctx, bookingID)
	}
}

// claimPayment atomically moves the order's single payment row from PENDING to
// PROCESSING and verifies the hold has not expired. If the claim is lost, the
// caller polls for the winning attempt's result.
func (s *Service) claimPayment(ctx context.Context, bookingID string) (bool, error) {
	claimed := false
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var status string
		if err := tx.Raw(`SELECT status FROM orders WHERE id = ?`, bookingID).Scan(&status).Error; err != nil {
			return err
		}
		if status != "PENDING_PAYMENT" {
			return nil
		}

		upd := tx.Exec(
			`UPDATE payments
			 SET status = 'PROCESSING',
			     processing_lease_until = now() + interval '2 minutes',
			     updated_at = now()
			 WHERE order_id = ?
			   AND (status = 'PENDING'
			        OR (status = 'PROCESSING'
			            AND (processing_lease_until IS NULL OR processing_lease_until <= now())))`,
			bookingID)
		if upd.Error != nil {
			return upd.Error
		}
		if upd.RowsAffected == 0 {
			return nil
		}

		var expired int64
		if err := tx.Raw(
			`SELECT count(*) FROM order_items
			 WHERE order_id = ? AND status = 'HELD' AND expires_at <= now()`, bookingID,
		).Scan(&expired).Error; err != nil {
			return err
		}
		if expired > 0 {
			// Roll back the claim: no charge happens for an expired hold.
			return errHoldExpiredBeforePayment
		}
		claimed = true
		return nil
	})
	if errors.Is(err, errHoldExpiredBeforePayment) {
		return false, errHoldExpiredBeforePayment
	}
	if err != nil {
		return false, fmt.Errorf("claim payment: %w", err)
	}
	return claimed, nil
}

// waitForPaymentResolution polls a booking whose payment is being handled by
// another concurrent request until its terminal state is visible.
func (s *Service) waitForPaymentResolution(ctx context.Context, bookingID string) (int, []byte, error) {
	deadline := time.Now().Add(s.pollTimeout)
	for {
		var row struct {
			OrderStatus   string
			PaymentStatus string
		}
		if err := s.db.WithContext(ctx).Raw(
			`SELECT o.status AS order_status, p.status AS payment_status
			 FROM orders o JOIN payments p ON p.order_id = o.id
			 WHERE o.id = ?`, bookingID,
		).Scan(&row).Error; err != nil {
			return 0, nil, fmt.Errorf("poll payment state: %w", err)
		}

		switch row.OrderStatus {
		case "PAID":
			return s.bookingOutcome(ctx, bookingID, http.StatusOK)
		case "PAYMENT_FAILED":
			o := errOutcome(402, "PAYMENT_FAILED", "Payment was declined (simulated).")
			return o.status, o.body, nil
		case "EXPIRED":
			o := errOutcome(410, "HOLD_EXPIRED", "Your reservation expired before payment was completed.")
			return o.status, o.body, nil
		case "CANCELLED":
			o := errOutcome(409, "BOOKING_NOT_PAYABLE", "Booking can no longer be paid.")
			return o.status, o.body, nil
		}

		if time.Now().After(deadline) {
			s.logFor(ctx).Warn("payment still in progress",
				zap.String("order_id", bookingID),
			)
			o := errOutcome(409, "PAYMENT_IN_PROGRESS", "A payment for this booking is already in progress. Retry shortly.")
			return o.status, o.body, nil
		}
		select {
		case <-ctx.Done():
			return 0, nil, ctx.Err()
		case <-time.After(s.pollInterval):
		}
	}
}

func (s *Service) bookingOutcome(ctx context.Context, bookingID string, status int) (int, []byte, error) {
	resp, err := loadBooking(s.db.WithContext(ctx), bookingID)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			o := errOutcome(404, "BOOKING_NOT_FOUND", "Booking not found.")
			return o.status, o.body, nil
		}
		return 0, nil, fmt.Errorf("load booking: %w", err)
	}
	body, err := json.Marshal(resp)
	if err != nil {
		return 0, nil, err
	}
	return status, body, nil
}

// expireUnpaidBooking releases an uncharged reservation whose hold already
// elapsed: items expire, inventory is restored once, order EXPIRED, payment
// VOIDED, and order.expired is written to the outbox. Returns 410.
func (s *Service) expireUnpaidBooking(ctx context.Context, order models.Order) (int, []byte, error) {
	out := errOutcome(410, "HOLD_EXPIRED", "Your reservation expired before payment was completed.")

	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := s.releaseHeldItems(tx, order.ID); err != nil {
			return err
		}
		orderUpd := tx.Exec(
			`UPDATE orders SET status = 'EXPIRED', updated_at = now() WHERE id = ? AND status = 'PENDING_PAYMENT'`,
			order.ID)
		if orderUpd.Error != nil {
			return orderUpd.Error
		}
		if err := tx.Exec(
			`UPDATE payments SET status = 'VOIDED', processing_lease_until = NULL, updated_at = now()
			 WHERE order_id = ? AND status = 'PENDING'`, order.ID).Error; err != nil {
			return err
		}
		refundUpd := tx.Exec(
			`UPDATE payments SET status = 'REFUNDED', processing_lease_until = NULL, updated_at = now()
			 WHERE order_id = ? AND status = 'PROCESSING'`, order.ID)
		if refundUpd.Error != nil {
			return refundUpd.Error
		}
		if orderUpd.RowsAffected == 0 {
			// Another path (reaper/competing request) already expired the order
			// and wrote its event; don't duplicate the outbox row.
			return nil
		}
		if refundUpd.RowsAffected == 1 {
			if err := insertOutbox(tx, "payment", order.ID, "payment.refunded", map[string]any{
				"orderId": order.ID, "reason": "hold_expired_before_payment",
			}); err != nil {
				return err
			}
		}
		return insertOutbox(tx, "order", order.ID, "order.expired", map[string]any{
			"orderId": order.ID, "reason": "hold_expired_before_payment",
		})
	})
	if err != nil {
		s.logFor(ctx).Error("expire unpaid booking failed",
			zap.String("order_id", order.ID),
			zap.String("user_id", order.UserID),
			zap.Error(err),
		)
		return 0, nil, fmt.Errorf("expire unpaid booking: %w", err)
	}
	s.logFor(ctx).Warn("hold expired before payment; reservation released",
		zap.String("order_id", order.ID),
		zap.String("user_id", order.UserID),
		zap.String("order_status", "EXPIRED"),
		zap.String("payment_status", "VOIDED"),
	)
	return out.status, out.body, nil
}

// failPayment releases HELD items, marks the order PAYMENT_FAILED and the
// claimed payment FAILED, and returns 402.
func (s *Service) failPayment(ctx context.Context, order models.Order, charge ChargeResult) (int, []byte, error) {
	out := errOutcome(402, "PAYMENT_FAILED", "Payment was declined (simulated).")

	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := s.releaseHeldItems(tx, order.ID); err != nil {
			return err
		}
		orderUpd := tx.Exec(
			`UPDATE orders SET status = 'PAYMENT_FAILED', updated_at = now() WHERE id = ? AND status = 'PENDING_PAYMENT'`,
			order.ID)
		if orderUpd.Error != nil {
			return orderUpd.Error
		}
		if orderUpd.RowsAffected != 1 {
			return errPaymentClaimLost
		}
		reason := charge.FailureReason
		if reason == "" {
			reason = "Payment declined"
		}
		upd := tx.Exec(
			`UPDATE payments SET status = 'FAILED', provider_ref = ?, failure_reason = ?, processing_lease_until = NULL, updated_at = now()
			 WHERE order_id = ? AND status = 'PROCESSING'`,
			charge.ProviderRef, reason, order.ID)
		if upd.Error != nil {
			return upd.Error
		}
		if upd.RowsAffected != 1 {
			return errPaymentClaimLost
		}
		return insertOutbox(tx, "order", order.ID, "order.payment_failed", map[string]any{
			"orderId": order.ID, "reason": reason,
		})
	})
	if errors.Is(err, errPaymentClaimLost) {
		// Roll back cleanly; the caller resolves the booking's current state
		// (e.g. the reaper already expired and refunded it).
		return 0, nil, err
	}
	if err != nil {
		s.logFor(ctx).Error("release after payment failure failed",
			zap.String("order_id", order.ID),
			zap.String("user_id", order.UserID),
			zap.Error(err),
		)
		return 0, nil, fmt.Errorf("release after payment failure: %w", err)
	}
	s.logFor(ctx).Warn("payment declined; hold released",
		zap.String("order_id", order.ID),
		zap.String("user_id", order.UserID),
		zap.String("provider_ref", charge.ProviderRef),
		zap.String("failure_reason", charge.FailureReason),
		zap.String("order_status", "PAYMENT_FAILED"),
		zap.String("payment_status", "FAILED"),
	)
	return out.status, out.body, nil
}

// confirmPayment confirms all HELD items if still unexpired, marks the order
// PAID and the claimed payment SUCCEEDED, writes order.paid and returns the
// BookingResponse (200). If the hold expired during the charge it compensates
// with a refund and returns 410.
func (s *Service) confirmPayment(ctx context.Context, order models.Order, charge ChargeResult) (int, []byte, error) {
	var status int
	var body []byte

	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var totalLines int64
		if err := tx.Raw(`SELECT count(*) FROM order_items WHERE order_id = ?`, order.ID).Scan(&totalLines).Error; err != nil {
			return err
		}
		upd := tx.Exec(
			`UPDATE order_items
			 SET status = 'CONFIRMED', updated_at = now()
			 WHERE order_id = ? AND status = 'HELD' AND expires_at > now()`,
			order.ID,
		)
		if upd.Error != nil {
			return upd.Error
		}
		if totalLines == 0 || upd.RowsAffected != totalLines {
			return errHoldExpired
		}

		orderUpd := tx.Exec(
			`UPDATE orders SET status = 'PAID', paid_at = now(), updated_at = now()
			 WHERE id = ? AND status = 'PENDING_PAYMENT'`, order.ID)
		if orderUpd.Error != nil {
			return orderUpd.Error
		}
		if orderUpd.RowsAffected != 1 {
			return errPaymentClaimLost
		}
		payUpd := tx.Exec(
			`UPDATE payments SET status = 'SUCCEEDED', provider_ref = ?, failure_reason = NULL, processing_lease_until = NULL, updated_at = now()
			 WHERE order_id = ? AND status = 'PROCESSING'`, charge.ProviderRef, order.ID)
		if payUpd.Error != nil {
			return payUpd.Error
		}
		if payUpd.RowsAffected != 1 {
			return errPaymentClaimLost
		}
		if err := insertOutbox(tx, "order", order.ID, "order.paid", map[string]any{
			"orderId": order.ID, "totalCents": order.TotalCents, "providerRef": charge.ProviderRef,
		}); err != nil {
			return err
		}

		resp, err := loadBooking(tx, order.ID)
		if err != nil {
			return err
		}
		body, err = json.Marshal(resp)
		if err != nil {
			return err
		}
		status = http.StatusOK
		return nil
	})

	if errors.Is(err, errHoldExpired) {
		s.logFor(ctx).Warn("hold expired before confirm; compensating charge",
			zap.String("order_id", order.ID),
			zap.String("user_id", order.UserID),
			zap.String("provider_ref", charge.ProviderRef),
		)
		return s.compensateExpiredPayment(ctx, order, charge)
	}
	if errors.Is(err, errPaymentClaimLost) {
		return 0, nil, err
	}
	if err != nil {
		s.logFor(ctx).Error("confirm payment failed",
			zap.String("order_id", order.ID),
			zap.String("user_id", order.UserID),
			zap.Error(err),
		)
		return 0, nil, fmt.Errorf("confirm payment: %w", err)
	}
	s.logFor(ctx).Info("booking confirmed",
		zap.String("order_id", order.ID),
		zap.String("user_id", order.UserID),
		zap.Int("total_cents", order.TotalCents),
		zap.String("provider_ref", charge.ProviderRef),
		zap.String("order_status", "PAID"),
	)
	return status, body, nil
}

// compensateExpiredPayment handles charge-succeeded-but-hold-expired: items
// expire, inventory is restored once, order EXPIRED, payment REFUNDED, outbox
// refund/expiry events — returns 410.
func (s *Service) compensateExpiredPayment(ctx context.Context, order models.Order, charge ChargeResult) (int, []byte, error) {
	out := errOutcome(410, "HOLD_EXPIRED", "Your reservation expired before payment was completed. Any charge was refunded.")

	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := s.releaseHeldItems(tx, order.ID); err != nil {
			return err
		}
		orderUpd := tx.Exec(
			`UPDATE orders SET status = 'EXPIRED', updated_at = now() WHERE id = ? AND status = 'PENDING_PAYMENT'`,
			order.ID)
		if orderUpd.Error != nil {
			return orderUpd.Error
		}
		payUpd := tx.Exec(
			`UPDATE payments SET status = 'REFUNDED', provider_ref = ?, failure_reason = NULL, processing_lease_until = NULL, updated_at = now()
			 WHERE order_id = ? AND status = 'PROCESSING'`, charge.ProviderRef, order.ID)
		if payUpd.Error != nil {
			return payUpd.Error
		}
		// Emit each event only for the transition this transaction won, so a
		// concurrent reaper expiry does not produce duplicate outbox rows.
		if payUpd.RowsAffected == 1 {
			if err := insertOutbox(tx, "payment", order.ID, "payment.refunded", map[string]any{
				"orderId": order.ID, "providerRef": charge.ProviderRef, "reason": "hold_expired",
			}); err != nil {
				return err
			}
		}
		if orderUpd.RowsAffected == 1 {
			return insertOutbox(tx, "order", order.ID, "order.expired", map[string]any{
				"orderId": order.ID,
			})
		}
		return nil
	})
	if err != nil {
		s.logFor(ctx).Error("compensation after hold expiry failed",
			zap.String("order_id", order.ID),
			zap.String("user_id", order.UserID),
			zap.Error(err),
		)
		return 0, nil, fmt.Errorf("compensate expired booking: %w", err)
	}
	s.logFor(ctx).Warn("hold expired before confirm; charge refunded",
		zap.String("order_id", order.ID),
		zap.String("user_id", order.UserID),
		zap.String("provider_ref", charge.ProviderRef),
		zap.String("order_status", "EXPIRED"),
		zap.String("payment_status", "REFUNDED"),
	)
	return out.status, out.body, nil
}

var errSoldOut = errors.New("sold out")

// allocateItemInventory consumes qty units of a tier's event-scoped inventory
// for one order_item. Fast path: take the whole qty from one bucket chosen at
// random (spreads concurrent reservations across buckets, each attempt is a
// single atomic conditional UPDATE). Fallback: if no single bucket has enough,
// split the qty across buckets in canonical bucket_no order (deadlock-safe). All
// decrements are recorded in booking_allocations so release/expiry restores
// exactly the buckets that were consumed.
func (s *Service) allocateItemInventory(ctx context.Context, tx *gorm.DB, eventID, tierID, orderItemID string, qty int) error {
	var bucketIDs []string
	if err := tx.Raw(
		`SELECT id FROM inventory_buckets WHERE event_id = ? AND tier_id = ? ORDER BY bucket_no`,
		eventID, tierID,
	).Scan(&bucketIDs).Error; err != nil {
		return err
	}
	if len(bucketIDs) == 0 {
		return errSoldOut
	}

	// Fast path: single-bucket atomic take, random start bucket to spread load.
	start := rand.IntN(len(bucketIDs))
	for k := 0; k < len(bucketIDs); k++ {
		bucketID := bucketIDs[(start+k)%len(bucketIDs)]
		upd := tx.Exec(
			`UPDATE inventory_buckets
			 SET remaining = remaining - ?, updated_at = now()
			 WHERE id = ? AND remaining >= ?`,
			qty, bucketID, qty,
		)
		if upd.Error != nil {
			return upd.Error
		}
		if upd.RowsAffected == 1 {
			if err := tx.Exec(
				`INSERT INTO booking_allocations (order_item_id, bucket_id, qty) VALUES (?, ?, ?)`,
				orderItemID, bucketID, qty,
			).Error; err != nil {
				return err
			}
			return nil
		}
	}

	// Fallback: split across buckets in canonical order.
	need := qty
	for attempt := 0; attempt < 5 && need > 0; attempt++ {
		progressed := false
		for _, bucketID := range bucketIDs {
			if need <= 0 {
				break
			}
			var rem int
			if err := tx.Raw(`SELECT remaining FROM inventory_buckets WHERE id = ?`, bucketID).Scan(&rem).Error; err != nil {
				return err
			}
			if rem <= 0 {
				continue
			}
			take := need
			if rem < take {
				take = rem
			}
			upd := tx.Exec(
				`UPDATE inventory_buckets
				 SET remaining = remaining - ?, updated_at = now()
				 WHERE id = ? AND remaining >= ?`,
				take, bucketID, take,
			)
			if upd.Error != nil {
				return upd.Error
			}
			if upd.RowsAffected == 1 {
				if err := tx.Exec(
					`INSERT INTO booking_allocations (order_item_id, bucket_id, qty) VALUES (?, ?, ?)
					 ON CONFLICT (order_item_id, bucket_id) DO UPDATE
					 SET qty = booking_allocations.qty + EXCLUDED.qty`,
					orderItemID, bucketID, take,
				).Error; err != nil {
					return err
				}
				need -= take
				progressed = true
			}
		}
		if !progressed {
			break
		}
	}
	if need > 0 {
		return errSoldOut
	}
	return nil
}

// restoreAllocationsForItems returns bucket inventory for a set of released or
// expired order items. Buckets are updated in (event_id, bucket_no) order to
// keep concurrent releases deadlock-free. Callers ensure each item transitions
// out of HELD exactly once, so inventory is restored exactly once.
func restoreAllocationsForItems(tx *gorm.DB, itemIDs []string) error {
	if len(itemIDs) == 0 {
		return nil
	}
	type alloc struct {
		BucketID string
		Qty      int
	}
	var rows []alloc
	if err := tx.Raw(
		`SELECT ba.bucket_id, ba.qty
		 FROM booking_allocations ba
		 JOIN inventory_buckets ib ON ib.id = ba.bucket_id
		 WHERE ba.order_item_id IN ?
		 ORDER BY ib.event_id, ib.bucket_no, ib.id, ba.order_item_id`,
		itemIDs,
	).Scan(&rows).Error; err != nil {
		return err
	}
	for _, r := range rows {
		if err := tx.Exec(
			`UPDATE inventory_buckets SET remaining = remaining + ?, updated_at = now() WHERE id = ?`,
			r.Qty, r.BucketID,
		).Error; err != nil {
			return err
		}
	}
	return nil
}

// releaseHeldItems performs an idempotent conditional release of every still
// HELD item for an order and restores the buckets each item allocated exactly
// once. Rows already transitioned by another path (reaper or a competing
// request) are skipped.
func (s *Service) releaseHeldItems(tx *gorm.DB, orderID string) error {
	var itemIDs []string
	if err := tx.Raw(
		`SELECT id FROM order_items WHERE order_id = ? AND status = 'HELD' ORDER BY id`, orderID,
	).Scan(&itemIDs).Error; err != nil {
		return err
	}
	released := make([]string, 0, len(itemIDs))
	for _, itemID := range itemIDs {
		upd := tx.Exec(
			`UPDATE order_items
			 SET status = CASE WHEN expires_at <= now() THEN 'EXPIRED' ELSE 'RELEASED' END, updated_at = now()
			 WHERE id = ? AND status = 'HELD'`, itemID)
		if upd.Error != nil {
			return upd.Error
		}
		if upd.RowsAffected == 1 {
			released = append(released, itemID)
		}
	}
	return restoreAllocationsForItems(tx, released)
}

func completeIdempotency(tx *gorm.DB, userID, key string, status int, body []byte) error {
	return tx.Exec(
		`UPDATE idempotency_keys
		 SET status = 'COMPLETED', response_status = ?, response_body = ?::jsonb, updated_at = now()
		 WHERE user_id = ? AND key = ?`,
		status, string(body), userID, key,
	).Error
}

func insertOutbox(tx *gorm.DB, aggregateType, aggregateID, eventType string, payload any) error {
	b, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	return tx.Exec(
		`INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
		 VALUES (?, ?, ?, ?::jsonb)`,
		aggregateType, aggregateID, eventType, string(b),
	).Error
}

// loadBooking builds the canonical BookingResponse from the database using the
// given GORM handle (works inside or outside a transaction).
func loadBooking(db *gorm.DB, orderID string) (*BookingResponse, error) {
	var o models.Order
	if err := db.Where("id = ?", orderID).First(&o).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	out, err := loadBookingsForOrders(db, []models.Order{o})
	if err != nil {
		return nil, err
	}
	if len(out) == 0 {
		return nil, ErrNotFound
	}
	return &out[0], nil
}

// loadBookingsForOrders builds BookingResponses for orders in input order with
// three batched queries (items and payments) instead of per-order N+1 queries.
func loadBookingsForOrders(db *gorm.DB, orders []models.Order) ([]BookingResponse, error) {
	out := make([]BookingResponse, 0, len(orders))
	if len(orders) == 0 {
		return out, nil
	}
	orderIDs := make([]string, len(orders))
	for i := range orders {
		orderIDs[i] = orders[i].ID
	}

	type bookingItemRow struct {
		OrderID        string     `gorm:"column:order_id"`
		TierID         string     `gorm:"column:tier_id"`
		TierCode       string     `gorm:"column:tier_code"`
		TierName       string     `gorm:"column:tier_name"`
		Qty            int        `gorm:"column:qty"`
		UnitPriceCents int        `gorm:"column:unit_price_cents"`
		LineTotalCents int        `gorm:"column:line_total_cents"`
		Status         string     `gorm:"column:status"`
		ExpiresAt      *time.Time `gorm:"column:expires_at"`
	}
	var itemRows []bookingItemRow
	if err := db.Raw(
		`SELECT oi.order_id, oi.tier_id, t.code AS tier_code, t.name AS tier_name,
		        oi.qty, oi.unit_price_cents, oi.line_total_cents, oi.status, oi.expires_at
		 FROM order_items oi
		 JOIN ticket_tiers t ON t.id = oi.tier_id
		 WHERE oi.order_id IN ?
		 ORDER BY oi.order_id, t.sort_order, oi.tier_id`, orderIDs,
	).Scan(&itemRows).Error; err != nil {
		return nil, err
	}
	itemsByOrder := make(map[string][]BookingItemResponse, len(orders))
	for _, row := range itemRows {
		item := BookingItemResponse{
			TierID:         row.TierID,
			TierCode:       row.TierCode,
			TierName:       row.TierName,
			Qty:            row.Qty,
			UnitPriceCents: row.UnitPriceCents,
			LineTotalCents: row.LineTotalCents,
			Status:         row.Status,
			ExpiresAt:      row.ExpiresAt,
		}
		if item.ExpiresAt != nil {
			utc := item.ExpiresAt.UTC()
			item.ExpiresAt = &utc
		}
		itemsByOrder[row.OrderID] = append(itemsByOrder[row.OrderID], item)
	}

	type paymentRow struct {
		OrderID       string  `gorm:"column:order_id"`
		Status        string  `gorm:"column:status"`
		Provider      string  `gorm:"column:provider"`
		ProviderRef   *string `gorm:"column:provider_ref"`
		FailureReason *string `gorm:"column:failure_reason"`
	}
	var paymentRows []paymentRow
	if err := db.Raw(
		`SELECT order_id, status, provider, provider_ref, failure_reason
		 FROM payments WHERE order_id IN ?`, orderIDs,
	).Scan(&paymentRows).Error; err != nil {
		return nil, err
	}
	paymentsByOrder := make(map[string]*PaymentResponse, len(paymentRows))
	for _, p := range paymentRows {
		paymentsByOrder[p.OrderID] = &PaymentResponse{
			Status:        p.Status,
			Provider:      p.Provider,
			ProviderRef:   p.ProviderRef,
			FailureReason: p.FailureReason,
		}
	}

	for _, o := range orders {
		var paidAt *time.Time
		if o.PaidAt != nil {
			utc := o.PaidAt.UTC()
			paidAt = &utc
		}
		resp := BookingResponse{
			ID:         o.ID,
			UserID:     o.UserID,
			EventID:    o.EventID,
			Status:     o.Status,
			TotalCents: o.TotalCents,
			Currency:   o.Currency,
			ExpiresAt:  o.ExpiresAt.UTC(),
			PaidAt:     paidAt,
			CreatedAt:  o.CreatedAt.UTC(),
			Items:      itemsByOrder[o.ID],
			Payment:    paymentsByOrder[o.ID],
		}
		if o.Status == "PENDING_PAYMENT" {
			resp.PaymentURL = "/api/bookings/" + o.ID + "/payment"
		}
		out = append(out, resp)
	}
	return out, nil
}

// GetBooking returns a confirmed/current view of a booking.
func (s *Service) GetBooking(ctx context.Context, id string) (*BookingResponse, error) {
	if !isUUID(id) {
		return nil, ErrNotFound
	}
	return loadBooking(s.db.WithContext(ctx), id)
}

// ListUserBookings returns a user's bookings newest first.
func (s *Service) ListUserBookings(ctx context.Context, userID string) ([]BookingResponse, error) {
	if !isUUID(userID) {
		return nil, ErrNotFound
	}
	db := s.db.WithContext(ctx)
	var count int64
	if err := db.Table("users").Where("id = ?", userID).Count(&count).Error; err != nil {
		return nil, err
	}
	if count == 0 {
		return nil, ErrNotFound
	}
	var orders []models.Order
	if err := db.Where("user_id = ?", userID).Order("created_at DESC").Limit(100).Find(&orders).Error; err != nil {
		return nil, err
	}
	return loadBookingsForOrders(db, orders)
}

// PurgeExpiredIdempotencyKeys removes idempotency rows past their TTL. Expired
// keys are already ignored by lookups (and replaced on reuse); this bounds
// table growth for keys that are never reused.
func (s *Service) PurgeExpiredIdempotencyKeys(ctx context.Context) (int64, error) {
	res := s.db.WithContext(ctx).Exec(`DELETE FROM idempotency_keys WHERE expires_at <= now()`)
	if res.Error != nil {
		return 0, fmt.Errorf("purge expired idempotency keys: %w", res.Error)
	}
	return res.RowsAffected, nil
}

// Ping checks database connectivity for /healthz.
func (s *Service) Ping(ctx context.Context) error {
	sqlDB, err := s.db.DB()
	if err != nil {
		return err
	}
	return sqlDB.PingContext(ctx)
}
