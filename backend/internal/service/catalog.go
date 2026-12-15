package service

import (
	"context"
	"errors"

	"gorm.io/gorm"

	"ticketbooking/internal/models"
)

// GetEvent returns an event with its tiers and live availability.
func (s *Service) GetEvent(ctx context.Context, eventID string) (*EventView, error) {
	if !isUUID(eventID) {
		return nil, ErrNotFound
	}
	db := s.db.WithContext(ctx)
	var ev models.Event
	if err := db.Where("id = ?", eventID).First(&ev).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return s.eventView(db, ev)
}

// ListEvents returns all events with their tiers and per-tier bucket
// availability in three queries total (events, global tiers, bucket sums
// grouped by event+tier), avoiding per-event N+1 queries.
func (s *Service) ListEvents(ctx context.Context) ([]EventView, error) {
	db := s.db.WithContext(ctx)
	var events []models.Event
	if err := db.Order("starts_at ASC").Find(&events).Error; err != nil {
		return nil, err
	}
	if len(events) == 0 {
		return []EventView{}, nil
	}

	var tiers []models.TicketTier
	if err := db.Order("sort_order ASC, id ASC").Find(&tiers).Error; err != nil {
		return nil, err
	}

	// Remaining per tier = sum of that tier's buckets for the event.
	var sums []struct {
		EventID   string
		TierID    string
		Remaining int
	}
	if err := db.Raw(
		`SELECT event_id, tier_id, COALESCE(SUM(remaining), 0)::integer AS remaining
		 FROM inventory_buckets GROUP BY event_id, tier_id`,
	).Scan(&sums).Error; err != nil {
		return nil, err
	}
	remainingByEventTier := make(map[string]map[string]int)
	for _, row := range sums {
		if remainingByEventTier[row.EventID] == nil {
			remainingByEventTier[row.EventID] = make(map[string]int)
		}
		remainingByEventTier[row.EventID][row.TierID] = row.Remaining
	}

	out := make([]EventView, 0, len(events))
	for _, ev := range events {
		out = append(out, buildEventView(ev, tiers, remainingByEventTier[ev.ID]))
	}
	return out, nil
}

func (s *Service) eventView(db *gorm.DB, ev models.Event) (*EventView, error) {
	var tiers []models.TicketTier
	if err := db.Order("sort_order ASC, id ASC").Find(&tiers).Error; err != nil {
		return nil, err
	}
	var sums []struct {
		TierID    string
		Remaining int
	}
	if err := db.Raw(
		`SELECT tier_id, COALESCE(SUM(remaining), 0)::integer AS remaining
		 FROM inventory_buckets WHERE event_id = ? GROUP BY tier_id`, ev.ID,
	).Scan(&sums).Error; err != nil {
		return nil, err
	}
	remainingByTier := make(map[string]int, len(sums))
	for _, row := range sums {
		remainingByTier[row.TierID] = row.Remaining
	}
	view := buildEventView(ev, tiers, remainingByTier)
	return &view, nil
}

func buildEventView(ev models.Event, tiers []models.TicketTier, remainingByTier map[string]int) EventView {
	view := EventView{
		ID:       ev.ID,
		Slug:     ev.Slug,
		Name:     ev.Name,
		Venue:    ev.Venue,
		StartsAt: ev.StartsAt.UTC(),
		Timezone: ev.Timezone,
		Currency: ev.Currency,
		Tiers:    make([]TierView, 0, len(tiers)),
	}
	for _, t := range tiers {
		remaining := remainingByTier[t.ID]
		view.Capacity += t.Capacity
		view.Remaining += remaining
		view.Tiers = append(view.Tiers, TierView{
			ID:          t.ID,
			Code:        t.Code,
			Name:        t.Name,
			PriceCents:  t.PriceCents,
			Capacity:    t.Capacity,
			Remaining:   remaining,
			MaxPerOrder: t.MaxPerOrder,
			SoldOut:     remaining <= 0,
		})
	}
	view.SoldOut = view.Remaining <= 0
	return view
}

// ListUsers returns mock users for the client-side picker.
func (s *Service) ListUsers(ctx context.Context) ([]UserView, error) {
	var users []models.User
	if err := s.db.WithContext(ctx).Order("display_name ASC").Find(&users).Error; err != nil {
		return nil, err
	}
	out := make([]UserView, 0, len(users))
	for _, u := range users {
		out = append(out, UserView{
			ID:          u.ID,
			DisplayName: u.DisplayName,
			Timezone:    u.Timezone,
			CountryCode: u.CountryCode,
		})
	}
	return out, nil
}
