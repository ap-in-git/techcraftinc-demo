# Booking lifecycle events

The service logs each state transition with order/correlation fields (all inheriting `request_id`):

| Event | Level | Key fields |
|---|---|---|
| `booking reserved` | INFO | `order_id`, `user_id`, `event_id`, `idempotency_key`, `total_cents`, `line_items`, `hold_expires_at`, `order_status=PENDING_PAYMENT` |
| `booking confirmed` | INFO | `order_id`, `user_id`, `provider_ref`, `order_status=PAID` |
| `idempotency replay` | INFO | `user_id`, `idempotency_key`, `status` |
| `idempotency key reused with different payload` | WARN | `user_id`, `idempotency_key` |
| `idempotency key still in progress` | WARN | `user_id`, `idempotency_key` |
| `booking rejected: sold out` / `event not found` / `tier not found` / `quantity exceeds per-order limit` | WARN | `event_id`, `tier_code`, `tier_id`, `requested_qty`, … |
| `payment declined; hold released` | WARN | `order_id`, `provider_ref`, `failure_reason`, `payment_status=FAILED` |
| `hold expired before confirm; charge refunded` | WARN | `order_id`, `provider_ref`, `order_status=EXPIRED`, `payment_status=REFUNDED` |
| `hold expired before payment; reservation released` | WARN | `order_id`, `order_status=EXPIRED`, `payment_status=VOIDED` |
| `payment still in progress` | WARN | `order_id` (concurrent payment poll timed out → 409) |
| `hold reaper expired holds` | INFO | `line_items` |
| `hold reaper error` | ERROR | `error` |
| `request failed` (handler 500) | ERROR | `operation`, `error`, plus request fields |
| `health check failed: database unavailable` | ERROR | underlying ping error (public body stays generic `503`) |
| `panic recovered` | ERROR | `panic`, `stack` (returns `500 INTERNAL_ERROR`) |
| `sql error` | ERROR | `error`, `sql`, `rows`, `elapsed` (GORM `ErrRecordNotFound` is not treated as error) |
| `slow sql` | WARN | `sql`, `rows`, `elapsed`, `threshold` (> 200ms) |
| `sql` | DEBUG | every statement when `LOG_LEVEL=debug` |
