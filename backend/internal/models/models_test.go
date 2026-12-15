package models

import "testing"

func TestTableNames(t *testing.T) {
	cases := []struct {
		got  string
		want string
	}{
		{User{}.TableName(), "users"},
		{Event{}.TableName(), "events"},
		{TicketTier{}.TableName(), "ticket_tiers"},
		{Order{}.TableName(), "orders"},
		{OrderItem{}.TableName(), "order_items"},
		{IdempotencyKey{}.TableName(), "idempotency_keys"},
		{Payment{}.TableName(), "payments"},
		{OutboxEvent{}.TableName(), "outbox_events"},
	}
	for _, tc := range cases {
		if tc.got != tc.want {
			t.Fatalf("TableName() = %q, want %q", tc.got, tc.want)
		}
	}
}
