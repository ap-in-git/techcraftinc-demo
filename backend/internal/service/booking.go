package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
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
	// in-flight request with the same idempotency key to finish.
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

// CreateBooking is the end-to-end booking orchestration:
//
//	Tx1 reserve (idempotency claim + atomic decrement + HELD items)
//	-> simulated charge OUTSIDE the transaction
//	-> Tx2 confirm (CONFIRMED + PAID) | release on failure | compensate on expiry
//
// It returns an HTTP-style (status, JSON body) outcome. Error is non-nil only
// for infrastructure failures.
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

	var userCount int64
	if err := s.db.WithContext(ctx).Table("users").Where("id = ?", userID).Count(&userCount).Error; err != nil {
		return 0, nil, fmt.Errorf("check user: %w", err)
	}
	if userCount == 0 {
		o := errOutcome(404, "USER_NOT_FOUND", "Unknown mock user.")
		return o.status, o.body, nil
	}

	// Phase 1: claim the idempotency key and reserve inventory in one short tx.
	// If a concurrent request with the same key is still running, poll briefly
	// for its stored snapshot instead of charging twice.
	var res *reservation
	deadline := time.Now().Add(s.pollTimeout)
	for {
		var replay *apiOutcome
		var inProgress bool
		var err error
		res, replay, inProgress, err = s.reserve(ctx, userID, idemKey, reqHash, norm)
		if err != nil {
			return 0, nil, err
		}
		if replay != nil {
			return replay.status, replay.body, nil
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

	// Phase 2: charge outside the database transaction. Simulated and
	// idempotent by order id; a real provider call would live here with a
	// timeout and circuit breaker.
	charge := s.pay.Charge(ctx, res.OrderID, res.TotalCents, norm.PaymentToken)
	if !charge.Success {
		return s.handlePaymentFailure(ctx, userID, idemKey, res, charge)
	}

	// Phase 3: confirm (or compensate if the hold expired meanwhile).
	return s.handlePaymentSuccess(ctx, userID, idemKey, res, charge)
}

// reserve runs Tx1: idempotency insert-or-read, then atomic decrement + order,
// payment and HELD item inserts. A business outcome is returned via the
// rollbackError so nothing partial is committed.
func (s *Service) reserve(ctx context.Context, userID, key, reqHash string, in *normalizedInput) (*reservation, *apiOutcome, bool, error) {
	var res *reservation
	var replay *apiOutcome
	inProgress := false

	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// The PK (user_id, key) is the concurrency primitive: exactly one
		// concurrent request can insert; duplicates fall through to reading.
		ins := tx.Exec(
			`INSERT INTO idempotency_keys (user_id, key, request_hash, status) VALUES (?, ?, ?, 'IN_PROGRESS')
			 ON CONFLICT (user_id, key) DO NOTHING`,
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
				replay = &apiOutcome{status: *existing.ResponseStatus, body: []byte(existing.ResponseBody)}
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
		res = r
		return nil
	})
	if err != nil {
		var re *rollbackError
		if errors.As(err, &re) {
			return nil, re.outcome, false, nil
		}
		return nil, nil, false, fmt.Errorf("reserve: %w", err)
	}

	if replay != nil {
		s.logFor(ctx).Info("idempotency replay",
			zap.String("user_id", userID),
			zap.String("idempotency_key", key),
			zap.Int("status", replay.status),
		)
		return nil, replay, false, nil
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
		)
	}
	return res, nil, false, nil
}

// reserveInventory validates the event/tiers, decrements each tier row
// atomically in ascending tier-id order (deadlock-safe), then inserts the
// PENDING_PAYMENT order, PENDING payment and HELD items.
func (s *Service) reserveInventory(ctx context.Context, tx *gorm.DB, userID string, in *normalizedInput) (*reservation, *apiOutcome, error) {
	var ev models.Event
	if err := tx.Where("id = ?", in.EventID).First(&ev).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			s.logFor(ctx).Warn("booking rejected: event not found",
				zap.String("user_id", userID),
				zap.String("event_id", in.EventID),
			)
			return nil, errOutcome(404, "EVENT_NOT_FOUND", "Event not found."), nil
		}
		return nil, nil, err
	}

	ids := make([]string, len(in.Items))
	for i, it := range in.Items {
		ids[i] = it.TierID
	}
	var tiers []models.TicketTier
	if err := tx.Where("event_id = ? AND id IN ?", in.EventID, ids).Find(&tiers).Error; err != nil {
		return nil, nil, err
	}
	if len(tiers) != len(ids) {
		s.logFor(ctx).Warn("booking rejected: tier not on event",
			zap.String("user_id", userID),
			zap.String("event_id", in.EventID),
		)
		return nil, errOutcome(400, "INVALID_TIER", "One or more tiers do not exist for this event."), nil
	}
	byID := make(map[string]models.TicketTier, len(tiers))
	for _, t := range tiers {
		byID[t.ID] = t
	}

	lines := make([]reservationLine, 0, len(in.Items))
	total := 0
	// in.Items is sorted by TierID by normalizeBookingInput -> deterministic
	// lock order across concurrent multi-tier requests.
	for _, it := range in.Items {
		t := byID[it.TierID]
		if it.Qty > t.MaxPerOrder {
			s.logFor(ctx).Warn("booking rejected: quantity exceeds per-order limit",
				zap.String("user_id", userID),
				zap.String("event_id", in.EventID),
				zap.String("tier_code", t.Code),
				zap.String("tier_id", t.ID),
				zap.Int("requested_qty", it.Qty),
				zap.Int("max_per_order", t.MaxPerOrder),
			)
			return nil, errOutcome(400, "QUANTITY_LIMIT_EXCEEDED",
				fmt.Sprintf("At most %d tickets per order for %s.", t.MaxPerOrder, t.Name)), nil
		}
		lines = append(lines, reservationLine{
			TierID:         t.ID,
			TierCode:       t.Code,
			TierName:       t.Name,
			Qty:            it.Qty,
			UnitPriceCents: t.PriceCents,
		})
		total += it.Qty * t.PriceCents
	}

	// Atomic conditional decrement. The row lock is the mutex; the CHECK
	// (remaining >= 0) is the backstop. Zero rows affected => sold out/conflict.
	for _, l := range lines {
		upd := tx.Exec(
			`UPDATE ticket_tiers
			 SET remaining = remaining - ?, updated_at = now()
			 WHERE id = ? AND event_id = ? AND remaining >= ?`,
			l.Qty, l.TierID, in.EventID, l.Qty,
		)
		if upd.Error != nil {
			return nil, nil, upd.Error
		}
		if upd.RowsAffected == 0 {
			s.logFor(ctx).Warn("booking rejected: sold out",
				zap.String("user_id", userID),
				zap.String("event_id", in.EventID),
				zap.String("tier_code", l.TierCode),
				zap.String("tier_id", l.TierID),
				zap.Int("requested_qty", l.Qty),
			)
			return nil, errOutcome(409, "SOLD_OUT", fmt.Sprintf("Not enough %s tickets remaining.", l.TierName)), nil
		}
	}

	// Expiry comes from the DB clock, never the Node/Go process clock.
	var expiresAt time.Time
	if err := tx.Raw(`SELECT now() + ` + holdTTL).Scan(&expiresAt).Error; err != nil {
		return nil, nil, err
	}

	orderID := uuid.NewString()
	if err := tx.Exec(
		`INSERT INTO orders (id, user_id, event_id, status, total_cents, currency, expires_at)
		 VALUES (?, ?, ?, 'PENDING_PAYMENT', ?, 'USD', ?)`,
		orderID, userID, in.EventID, total, expiresAt,
	).Error; err != nil {
		return nil, nil, err
	}
	if err := tx.Exec(
		`INSERT INTO payments (id, order_id, amount_cents, currency, status, provider)
		 VALUES (?, ?, ?, 'USD', 'PENDING', 'simulated')`,
		uuid.NewString(), orderID, total,
	).Error; err != nil {
		return nil, nil, err
	}
	for _, l := range lines {
		if err := tx.Exec(
			`INSERT INTO order_items (id, order_id, tier_id, qty, unit_price_cents, status, expires_at)
			 VALUES (?, ?, ?, ?, ?, 'HELD', ?)`,
			uuid.NewString(), orderID, l.TierID, l.Qty, l.UnitPriceCents, expiresAt,
		).Error; err != nil {
			return nil, nil, err
		}
	}

	return &reservation{
		OrderID:    orderID,
		UserID:     userID,
		EventID:    in.EventID,
		TotalCents: total,
		ExpiresAt:  expiresAt,
		Lines:      lines,
	}, nil, nil
}

// handlePaymentSuccess confirms all HELD items if still unexpired, then marks
// the order PAID and payment SUCCEEDED and stores the replayable response.
func (s *Service) handlePaymentSuccess(ctx context.Context, userID, key string, res *reservation, charge ChargeResult) (int, []byte, error) {
	var status int
	var body []byte

	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// All lines must transition together, and only while unexpired.
		upd := tx.Exec(
			`UPDATE order_items
			 SET status = 'CONFIRMED', updated_at = now()
			 WHERE order_id = ? AND status = 'HELD' AND expires_at > now()`,
			res.OrderID,
		)
		if upd.Error != nil {
			return upd.Error
		}
		if upd.RowsAffected != int64(len(res.Lines)) {
			return errHoldExpired
		}

		if err := tx.Exec(
			`UPDATE orders SET status = 'PAID', paid_at = now(), updated_at = now()
			 WHERE id = ? AND status = 'PENDING_PAYMENT'`, res.OrderID).Error; err != nil {
			return err
		}
		if err := tx.Exec(
			`UPDATE payments SET status = 'SUCCEEDED', provider_ref = ?, failure_reason = NULL, updated_at = now()
			 WHERE order_id = ?`, charge.ProviderRef, res.OrderID).Error; err != nil {
			return err
		}
		if err := insertOutbox(tx, "order", res.OrderID, "order.paid", map[string]any{
			"orderId": res.OrderID, "totalCents": res.TotalCents, "providerRef": charge.ProviderRef,
		}); err != nil {
			return err
		}

		resp, err := loadBooking(tx, res.OrderID)
		if err != nil {
			return err
		}
		body, err = json.Marshal(resp)
		if err != nil {
			return err
		}
		status = http.StatusCreated
		return completeIdempotency(tx, userID, key, status, body)
	})

	if errors.Is(err, errHoldExpired) {
		s.logFor(ctx).Warn("hold expired before confirm; compensating charge",
			zap.String("order_id", res.OrderID),
			zap.String("user_id", userID),
			zap.String("idempotency_key", key),
			zap.String("provider_ref", charge.ProviderRef),
		)
		return s.handleExpiredAfterCharge(ctx, userID, key, res, charge)
	}
	if err != nil {
		s.logFor(ctx).Error("confirm booking failed",
			zap.String("order_id", res.OrderID),
			zap.String("user_id", userID),
			zap.String("idempotency_key", key),
			zap.Error(err),
		)
		return 0, nil, fmt.Errorf("confirm booking: %w", err)
	}
	s.logFor(ctx).Info("booking confirmed",
		zap.String("order_id", res.OrderID),
		zap.String("user_id", userID),
		zap.String("idempotency_key", key),
		zap.Int("total_cents", res.TotalCents),
		zap.String("provider_ref", charge.ProviderRef),
		zap.String("order_status", "PAID"),
	)
	return status, body, nil
}

// handleExpiredAfterCharge is the compensation path: payment succeeded outside
// the transaction but the hold expired before confirmation. Release/expire the
// HELD items (restoring inventory once), mark the order EXPIRED, refund the
// payment (simulated) and store a 410 snapshot for idempotent replay.
func (s *Service) handleExpiredAfterCharge(ctx context.Context, userID, key string, res *reservation, charge ChargeResult) (int, []byte, error) {
	out := errOutcome(410, "HOLD_EXPIRED", "Your reservation expired before payment could be confirmed. Any charge was refunded.")

	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := s.releaseHeldItems(tx, res.OrderID); err != nil {
			return err
		}
		if err := tx.Exec(
			`UPDATE orders SET status = 'EXPIRED', updated_at = now() WHERE id = ? AND status = 'PENDING_PAYMENT'`,
			res.OrderID).Error; err != nil {
			return err
		}
		if err := tx.Exec(
			`UPDATE payments SET status = 'REFUNDED', provider_ref = ?, failure_reason = NULL, updated_at = now()
			 WHERE order_id = ?`, charge.ProviderRef, res.OrderID).Error; err != nil {
			return err
		}
		if err := insertOutbox(tx, "payment", res.OrderID, "payment.refunded", map[string]any{
			"orderId": res.OrderID, "providerRef": charge.ProviderRef, "reason": "hold_expired",
		}); err != nil {
			return err
		}
		if err := insertOutbox(tx, "order", res.OrderID, "order.expired", map[string]any{
			"orderId": res.OrderID,
		}); err != nil {
			return err
		}
		return completeIdempotency(tx, userID, key, out.status, out.body)
	})
	if err != nil {
		s.logFor(ctx).Error("compensation after hold expiry failed",
			zap.String("order_id", res.OrderID),
			zap.String("user_id", userID),
			zap.String("idempotency_key", key),
			zap.Error(err),
		)
		return 0, nil, fmt.Errorf("compensate expired booking: %w", err)
	}
	s.logFor(ctx).Warn("hold expired before confirm; charge refunded",
		zap.String("order_id", res.OrderID),
		zap.String("user_id", userID),
		zap.String("idempotency_key", key),
		zap.String("provider_ref", charge.ProviderRef),
		zap.String("order_status", "EXPIRED"),
		zap.String("payment_status", "REFUNDED"),
	)
	return out.status, out.body, nil
}

// handlePaymentFailure releases the HELD items (restoring remaining exactly
// once), marks the payment FAILED and order PAYMENT_FAILED, and stores a 402
// response snapshot.
func (s *Service) handlePaymentFailure(ctx context.Context, userID, key string, res *reservation, charge ChargeResult) (int, []byte, error) {
	out := errOutcome(402, "PAYMENT_FAILED", "Payment was declined (simulated).")

	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := s.releaseHeldItems(tx, res.OrderID); err != nil {
			return err
		}
		if err := tx.Exec(
			`UPDATE orders SET status = 'PAYMENT_FAILED', updated_at = now() WHERE id = ? AND status = 'PENDING_PAYMENT'`,
			res.OrderID).Error; err != nil {
			return err
		}
		reason := charge.FailureReason
		if reason == "" {
			reason = "Payment declined"
		}
		if err := tx.Exec(
			`UPDATE payments SET status = 'FAILED', provider_ref = ?, failure_reason = ?, updated_at = now()
			 WHERE order_id = ?`, charge.ProviderRef, reason, res.OrderID).Error; err != nil {
			return err
		}
		if err := insertOutbox(tx, "order", res.OrderID, "order.payment_failed", map[string]any{
			"orderId": res.OrderID, "reason": reason,
		}); err != nil {
			return err
		}
		return completeIdempotency(tx, userID, key, out.status, out.body)
	})
	if err != nil {
		s.logFor(ctx).Error("release after payment failure failed",
			zap.String("order_id", res.OrderID),
			zap.String("user_id", userID),
			zap.String("idempotency_key", key),
			zap.Error(err),
		)
		return 0, nil, fmt.Errorf("release after payment failure: %w", err)
	}
	s.logFor(ctx).Warn("payment declined; hold released",
		zap.String("order_id", res.OrderID),
		zap.String("user_id", userID),
		zap.String("idempotency_key", key),
		zap.String("provider_ref", charge.ProviderRef),
		zap.String("failure_reason", charge.FailureReason),
		zap.String("order_status", "PAYMENT_FAILED"),
		zap.String("payment_status", "FAILED"),
	)
	return out.status, out.body, nil
}

// releaseHeldItems performs an idempotent conditional release of every still
// HELD item for an order and restores inventory exactly once per row.
// Rows already transitioned by another path (reaper or a competing request)
// are skipped.
func (s *Service) releaseHeldItems(tx *gorm.DB, orderID string) error {
	type row struct {
		ID     string
		TierID string
		Qty    int
	}
	var rows []row
	if err := tx.Raw(
		`SELECT id, tier_id, qty FROM order_items WHERE order_id = ? AND status = 'HELD' ORDER BY id`,
		orderID,
	).Scan(&rows).Error; err != nil {
		return err
	}
	for _, r := range rows {
		upd := tx.Exec(
			`UPDATE order_items
			 SET status = CASE WHEN expires_at <= now() THEN 'EXPIRED' ELSE 'RELEASED' END, updated_at = now()
			 WHERE id = ? AND status = 'HELD'`, r.ID)
		if upd.Error != nil {
			return upd.Error
		}
		// Only the winning transition restores inventory — exactly once.
		if upd.RowsAffected == 1 {
			if err := tx.Exec(
				`UPDATE ticket_tiers SET remaining = remaining + ?, updated_at = now() WHERE id = ?`,
				r.Qty, r.TierID,
			).Error; err != nil {
				return err
			}
		}
	}
	return nil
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
	var items []BookingItemResponse
	if err := db.Raw(
		`SELECT oi.tier_id, t.code AS tier_code, t.name AS tier_name,
		        oi.qty, oi.unit_price_cents, oi.line_total_cents, oi.status, oi.expires_at
		 FROM order_items oi
		 JOIN ticket_tiers t ON t.id = oi.tier_id
		 WHERE oi.order_id = ?
		 ORDER BY t.sort_order, oi.tier_id`, orderID,
	).Scan(&items).Error; err != nil {
		return nil, err
	}
	for i := range items {
		if items[i].ExpiresAt != nil {
			utc := items[i].ExpiresAt.UTC()
			items[i].ExpiresAt = &utc
		}
	}
	var paidAt *time.Time
	if o.PaidAt != nil {
		utc := o.PaidAt.UTC()
		paidAt = &utc
	}
	resp := &BookingResponse{
		ID:         o.ID,
		UserID:     o.UserID,
		EventID:    o.EventID,
		Status:     o.Status,
		TotalCents: o.TotalCents,
		Currency:   o.Currency,
		ExpiresAt:  o.ExpiresAt.UTC(),
		PaidAt:     paidAt,
		CreatedAt:  o.CreatedAt.UTC(),
		Items:      items,
	}
	var p models.Payment
	if err := db.Where("order_id = ?", o.ID).First(&p).Error; err == nil {
		resp.Payment = &PaymentResponse{
			Status:        p.Status,
			Provider:      p.Provider,
			ProviderRef:   p.ProviderRef,
			FailureReason: p.FailureReason,
		}
	} else if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	return resp, nil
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
	var ids []string
	if err := db.Raw(`SELECT id FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 100`, userID).Scan(&ids).Error; err != nil {
		return nil, err
	}
	out := make([]BookingResponse, 0, len(ids))
	for _, id := range ids {
		b, err := loadBooking(db, id)
		if err != nil {
			return nil, err
		}
		out = append(out, *b)
	}
	return out, nil
}

// Ping checks database connectivity for /healthz.
func (s *Service) Ping(ctx context.Context) error {
	sqlDB, err := s.db.DB()
	if err != nil {
		return err
	}
	return sqlDB.PingContext(ctx)
}
