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

// ListEvents returns all events with their tiers in two queries total:
// one SELECT for events and one SELECT for the global ticket tiers (tiers are
// no longer tied to an event, so every event shares the same tier set).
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

	out := make([]EventView, 0, len(events))
	for _, ev := range events {
		out = append(out, buildEventView(ev, tiers))
	}
	return out, nil
}

func (s *Service) eventView(db *gorm.DB, ev models.Event) (*EventView, error) {
	var tiers []models.TicketTier
	if err := db.Order("sort_order ASC, id ASC").Find(&tiers).Error; err != nil {
		return nil, err
	}
	view := buildEventView(ev, tiers)
	return &view, nil
}

func buildEventView(ev models.Event, tiers []models.TicketTier) EventView {
	view := EventView{
		ID:        ev.ID,
		Slug:      ev.Slug,
		Name:      ev.Name,
		Venue:     ev.Venue,
		StartsAt:  ev.StartsAt.UTC(),
		Timezone:  ev.Timezone,
		Currency:  ev.Currency,
		Capacity:  ev.Capacity,
		Remaining: ev.Remaining,
		SoldOut:   ev.Remaining <= 0,
		Tiers:     make([]TierView, 0, len(tiers)),
	}
	for _, t := range tiers {
		view.Tiers = append(view.Tiers, TierView{
			ID:          t.ID,
			Code:        t.Code,
			Name:        t.Name,
			PriceCents:  t.PriceCents,
			MaxPerOrder: t.MaxPerOrder,
		})
	}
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
