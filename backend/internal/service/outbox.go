package service

import (
	"context"
	"fmt"
	"time"

	"go.uber.org/zap"
	"gorm.io/gorm"
)

const (
	outboxBatchSize = 100
	// outboxRetentionDays bounds how long processed outbox rows are kept before
	// the worker deletes them. Unprocessed rows are never deleted by retention.
	outboxRetentionDays = 7
)

type outboxEventRow struct {
	ID            int64  `gorm:"column:id"`
	AggregateType string `gorm:"column:aggregate_type"`
	AggregateID   string `gorm:"column:aggregate_id"`
	EventType     string `gorm:"column:event_type"`
}

// ProcessOutboxOnce claims a batch of ready outbox events with SKIP LOCKED,
// marks them processed (the "delivery" is simulated by structured logging since
// no downstream consumer exists in this app), and deletes processed rows older
// than the retention window.
func (s *Service) ProcessOutboxOnce(ctx context.Context) (int, error) {
	var rows []outboxEventRow
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Raw(
			`SELECT id, aggregate_type, aggregate_id, event_type
			 FROM outbox_events
			 WHERE processed_at IS NULL AND available_at <= now()
			 ORDER BY id
			 FOR UPDATE SKIP LOCKED
			 LIMIT ?`, outboxBatchSize,
		).Scan(&rows).Error; err != nil {
			return err
		}
		if len(rows) > 0 {
			ids := make([]int64, len(rows))
			for i, r := range rows {
				ids[i] = r.ID
			}
			if err := tx.Exec(
				`UPDATE outbox_events
				 SET processed_at = now(), attempts = attempts + 1
				 WHERE id IN ?`, ids,
			).Error; err != nil {
				return err
			}
		}
		return tx.Exec(fmt.Sprintf(
			`DELETE FROM outbox_events
			 WHERE processed_at IS NOT NULL
			   AND processed_at < now() - interval '%d days'`,
			outboxRetentionDays,
		)).Error
	})
	if err != nil {
		return 0, fmt.Errorf("process outbox: %w", err)
	}
	for _, r := range rows {
		s.logFor(ctx).Info("outbox event delivered",
			zap.Int64("outbox_id", r.ID),
			zap.String("aggregate_type", r.AggregateType),
			zap.String("aggregate_id", r.AggregateID),
			zap.String("event_type", r.EventType),
		)
	}
	return len(rows), nil
}

// RunOutbox runs ProcessOutboxOnce on a ticker until ctx is cancelled, logging
// dispatch counts and failures through zap.
func (s *Service) RunOutbox(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = 5 * time.Second
	}
	lg := s.logFor(ctx)
	lg.Info("outbox worker started", zap.Duration("interval", interval))
	defer lg.Info("outbox worker stopped")

	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			n, err := s.ProcessOutboxOnce(ctx)
			if err != nil {
				s.logFor(ctx).Error("outbox worker error", zap.Error(err))
				continue
			}
			if n > 0 {
				s.logFor(ctx).Info("outbox events processed", zap.Int("events", n))
			}
		}
	}
}
