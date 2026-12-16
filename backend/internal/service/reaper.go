package service

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"go.uber.org/zap"
	"gorm.io/gorm"
)

// ExpireHoldsOnce claims a batch of expired HELD items with SKIP LOCKED,
// transitions each to EXPIRED and restores its bucket allocations exactly once. If an order
// has no HELD items left and is still PENDING_PAYMENT, it becomes EXPIRED, a
// PENDING payment is VOIDED, any stale IN_PROGRESS idempotency snapshot is
// completed with a 410, and an order.expired event is written to the outbox.
//
// Returns the number of expired line items.
func (s *Service) ExpireHoldsOnce(ctx context.Context) (int, error) {
	expired := 0

	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		type holdRow struct {
			ID      string
			OrderID string
		}
		var rows []holdRow
		if err := tx.Raw(
			`SELECT id, order_id
			 FROM order_items
			 WHERE status = 'HELD' AND expires_at <= now()
			 ORDER BY expires_at, id
			 FOR UPDATE SKIP LOCKED
			 LIMIT 100`,
		).Scan(&rows).Error; err != nil {
			return err
		}
		if len(rows) == 0 {
			return nil
		}

		affectedOrders := make(map[string]struct{})
		expiredItems := make([]string, 0, len(rows))
		for _, r := range rows {
			upd := tx.Exec(
				`UPDATE order_items
				 SET status = 'EXPIRED', updated_at = now()
				 WHERE id = ? AND status = 'HELD' AND expires_at <= now()`,
				r.ID,
			)
			if upd.Error != nil {
				return upd.Error
			}
			// Only the winning transition restores inventory — idempotent.
			if upd.RowsAffected == 1 {
				expiredItems = append(expiredItems, r.ID)
				expired++
				affectedOrders[r.OrderID] = struct{}{}
			}
		}
		// Restore the buckets allocated to each expired item, exactly once.
		if err := restoreAllocationsForItems(tx, expiredItems); err != nil {
			return err
		}

		for orderID := range affectedOrders {
			var heldLeft int64
			if err := tx.Raw(
				`SELECT count(*) FROM order_items WHERE order_id = ? AND status = 'HELD'`, orderID,
			).Scan(&heldLeft).Error; err != nil {
				return err
			}
			if heldLeft > 0 {
				continue
			}
			upd := tx.Exec(
				`UPDATE orders SET status = 'EXPIRED', updated_at = now()
				 WHERE id = ? AND status = 'PENDING_PAYMENT'`, orderID,
			)
			if upd.Error != nil {
				return upd.Error
			}
			if upd.RowsAffected == 0 {
				continue
			}
			if err := tx.Exec(
				`UPDATE payments SET status = 'VOIDED', processing_lease_until = NULL, updated_at = now()
				 WHERE order_id = ? AND status = 'PENDING'`, orderID,
			).Error; err != nil {
				return err
			}
			// A payment attempt that was mid-flight when the hold expired is
			// compensated (the simulated provider has no real void semantics).
			refundUpd := tx.Exec(
				`UPDATE payments SET status = 'REFUNDED', processing_lease_until = NULL, updated_at = now()
				 WHERE order_id = ? AND status = 'PROCESSING'`, orderID,
			)
			if refundUpd.Error != nil {
				return refundUpd.Error
			}
			if refundUpd.RowsAffected == 1 {
				if err := insertOutbox(tx, "payment", orderID, "payment.refunded", map[string]any{
					"orderId": orderID, "reason": "hold_expired",
				}); err != nil {
					return err
				}
			}
			expiredBody, _ := json.Marshal(ErrorEnvelope{Error: ErrorBody{
				Code:    "HOLD_EXPIRED",
				Message: "Your reservation expired before payment was completed.",
			}})
			if err := tx.Exec(
				`UPDATE idempotency_keys
				 SET status = 'COMPLETED', response_status = 410, response_body = ?::jsonb, updated_at = now()
				 WHERE order_id = ? AND status = 'IN_PROGRESS'`,
				string(expiredBody), orderID,
			).Error; err != nil {
				return err
			}
			if err := insertOutbox(tx, "order", orderID, "order.expired", map[string]any{
				"orderId": orderID,
			}); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return 0, fmt.Errorf("expire holds: %w", err)
	}
	return expired, nil
}

// RunReaper runs ExpireHoldsOnce on a ticker until ctx is cancelled, logging
// ticks that expire holds and any failures through zap.
func (s *Service) RunReaper(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = 5 * time.Second
	}
	lg := s.logFor(ctx)
	lg.Info("hold reaper started", zap.Duration("interval", interval))
	defer lg.Info("hold reaper stopped")

	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			n, err := s.ExpireHoldsOnce(ctx)
			if err != nil {
				s.logFor(ctx).Error("hold reaper error", zap.Error(err))
				continue
			}
			if n > 0 {
				s.logFor(ctx).Info("hold reaper expired holds", zap.Int("line_items", n))
			}
			if purged, err := s.PurgeExpiredIdempotencyKeys(ctx); err != nil {
				s.logFor(ctx).Error("idempotency cleanup error", zap.Error(err))
			} else if purged > 0 {
				s.logFor(ctx).Info("expired idempotency keys purged", zap.Int64("keys", purged))
			}
		}
	}
}
