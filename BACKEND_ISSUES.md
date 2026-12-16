# Backend Issues

All issues found during the backend review are now fixed. Tests pass (`go test ./...` and `go test -race ./...`).

## Open issues

None.

## Resolved issues

### 1. Reaper racing with in-flight payments — Fixed

**Files changed:** `backend/internal/service/booking.go`, `backend/internal/service/reaper.go`, `backend/internal/service/service_test.go`

The reaper could mark an in-flight `PROCESSING` payment as `REFUNDED` and expire the order while the payment handler was still charging, causing:
- a `500` when the charge later declined (`payment claim lost while failing payment`),
- duplicate `order.expired` outbox events when a successful charge compensated,
- a missing `payment.refunded` outbox event when the reaper performed the refund.

Fixed by:
- emitting `payment.refunded` from the reaper when it refunds a `PROCESSING` payment,
- making `failPayment`/`confirmPayment` check affected rows and roll back on lost claims,
- resolving lost claims to the booking's current terminal state (`410 HOLD_EXPIRED` in the reaper race),
- emitting outbox events in `expireUnpaidBooking`/`compensateExpiredPayment` only for transitions the transaction actually won.

Regression tests: `TestReaperRaceDuringChargeDecline`, `TestReaperRaceDuringChargeSuccess`.

### 2. `ListUserBookings` N+1 — Fixed

**Files changed:** `backend/internal/service/booking.go`, `backend/internal/service/catalog_test.go`

`ListUserBookings` now fetches orders directly and batch-loads order items and payments for all returned orders in three queries (plus the user-existence check = 4 SELECTs total), instead of calling `loadBooking` per booking (~300 queries for 100 bookings).

Regression test: `TestListUserBookingsBatchesQueries`.

### 3. Reaper's idempotency lookup missing index — Fixed

**Files changed:** `backend/internal/database/migrations/007_backend_hardening.sql`

Added partial index `idempotency_keys_order_idx ON idempotency_keys (order_id) WHERE order_id IS NOT NULL` supporting the reaper's `WHERE order_id = ? AND status = 'IN_PROGRESS'` lookup.

### 4. Idempotency key TTL never enforced — Fixed

**Files changed:** `backend/internal/service/booking.go`, `backend/internal/service/reaper.go`, `backend/internal/service/service_test.go`

- Idempotency lookup ignores rows where `expires_at <= now()`.
- `reserve` replaces an expired row in-place via `ON CONFLICT ... DO UPDATE ... WHERE expires_at <= now()` and refreshes `expires_at` to 24 hours.
- `PurgeExpiredIdempotencyKeys` deletes expired rows and is called on every reaper tick.

Regression test: `TestIdempotencyTTLEnforcedAndPurged`.

### 5. Migrations not concurrency-safe — Fixed

**Files changed:** `backend/internal/database/database.go`, `backend/internal/database/database_test.go`

`Migrate` runs on a dedicated connection holding a session-level PostgreSQL advisory lock (`pg_advisory_lock`) and unlocks on completion, serializing concurrent API startups.

Regression test: `TestMigrateConcurrentIsSafe`.

### 6. HTTP server / request-body hardening gaps — Fixed

**Files changed:** `backend/cmd/server/main.go`, `backend/internal/api/handlers.go`, `backend/internal/api/api_test.go`

- Added `ReadTimeout`, `WriteTimeout`, and `IdleTimeout` to the HTTP server.
- Request bodies are limited to 64 KiB via `http.MaxBytesReader`; oversized bodies return `413 REQUEST_TOO_LARGE`.

Regression test coverage in `TestRequestHardeningAndValidationOrder`.

### 7. Stale `PROCESSING` payment claims block retries — Fixed

**Files changed:** `backend/internal/service/booking.go`, `backend/internal/service/reaper.go`, `backend/internal/database/migrations/007_backend_hardening.sql`, `backend/internal/service/service_test.go`

Added `payments.processing_lease_until` (2-minute lease set on claim). A retry can reclaim a `PROCESSING` payment whose lease has expired instead of returning `409 PAYMENT_IN_PROGRESS` until hold expiry. Terminal transitions clear the lease; if a stale claim is reclaimed after the hold elapsed, `expireUnpaidBooking` refunds the payment and emits `payment.refunded` + `order.expired`.

Regression tests: `TestStaleProcessingPaymentReclaimed`, `TestActiveProcessingPaymentNotReclaimed`, `TestStaleProcessingExpiredHoldRefunded`.

### 8. Outbox events had no consumer — Fixed

**Files changed:** `backend/internal/service/outbox.go`, `backend/cmd/server/main.go`, `backend/internal/config/config.go`, `backend/internal/service/service_test.go`

Added an outbox worker (`RunOutbox`, env `RUN_OUTBOX` / `OUTBOX_INTERVAL`, default enabled every 5s) that:
- claims ready events with `FOR UPDATE SKIP LOCKED`,
- marks them processed and increments `attempts`,
- logs delivery through structured logging,
- deletes processed events older than 7 days.

Regression test: `TestProcessOutboxDispatchesAndPurges`.

### 9. API validation order inconsistency — Fixed

**Files changed:** `backend/internal/api/handlers.go`, `backend/internal/api/api_test.go`

Required headers (`X-User-Id`, `Idempotency-Key`) are validated before JSON body decoding, so missing/idempotency errors take precedence over malformed JSON, matching the service error codes.

Regression test coverage in `TestRequestHardeningAndValidationOrder`.
