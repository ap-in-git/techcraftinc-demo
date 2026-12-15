# Ticket Booking API — Go + Gin + GORM + PostgreSQL

Backend for the concert ticket booking take-home. PostgreSQL runs in a local **podman** container; the Go API applies the SQL migration and seed on startup.

## Stack

- Go 1.25, [Gin](https://github.com/gin-gonic/gin) (HTTP), [GORM](https://gorm.io) (database driver)
- PostgreSQL 16 in podman (`techcraft-postgres`, host port `5433`)
- Inventory (`capacity`, `remaining`) lives on `events`; ticket tiers are global pricing/limits (no `event_id`, unique `code`) — migrations `001_init.sql` + `002_drop_tier_event_id.sql` + `003_move_capacity_to_events.sql`
- Structured logging with [zap](https://github.com/uber-go/zap) + rotating files (lumberjack)
- No auth — mocked users via `X-User-Id`

## Quick start

```bash
cd backend
./scripts/db-up.sh          # starts podman container + creates test DBs
go run ./cmd/seed           # seeds the demo event, tiers and mock users (Go, not SQL)
go run ./cmd/server         # migrates then starts API on :8080 (+ hold reaper)
```

Or with the Makefile: `make db-up && make seed && make run`.

Seed is a standalone command (`cmd/seed`, GORM-backed in `internal/seed`), not a SQL
file and not run by the server:

```bash
go run ./cmd/seed           # idempotent: inserts missing baseline rows, leaves existing data alone
go run ./cmd/seed -reset    # destructive: TRUNCATE all tables then reseed (local dev/tests)
```

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8080` | HTTP listen port |
| `DATABASE_URL` | `postgres://ticket:ticket_secret@localhost:5433/ticket_booking?sslmode=disable` | Postgres DSN |
| `RUN_REAPER` | `true` | Run the background hold-expiry worker |
| `REAPER_INTERVAL` | `5s` | Reaper tick interval |
| `APP_ENV` | `development` | Set `production` for JSON default log format + Gin release mode |
| `LOG_LEVEL` | `info` | `debug` / `info` / `warn` / `error` |
| `LOG_FORMAT` | `console` (`json` in production) | `console` or `json` |
| `LOG_FILE` | `logs/backend.log` | Rotating file (50 MB × 7 backups, 30 days, gzip). `-` / `off` / `none` disables file output |

## API

Base URL: `http://localhost:8080`

| Method | Path | Notes |
|---|---|---|
| GET | `/healthz` | DB ping (`200` / `503`) |
| GET | `/api/events` | All events with tiers + live availability |
| GET | `/api/events/:id` | One event with tiers + availability |
| GET | `/api/users` | Mock users for the picker |
| GET | `/api/users/:id/bookings` | Bookings for a mock user |
| GET | `/api/bookings/:id` | Booking with items + payment |
| POST | `/api/bookings` | Create a booking |

### Create a booking

Headers:

- `X-User-Id: <mock user uuid>` — required
- `Idempotency-Key: <client-generated string ≤ 128 chars>` — required; same key + same payload replays the stored response; same key + different payload → `422`
- `Content-Type: application/json`

Body:

```json
{
  "eventId": "10000000-0000-4000-8000-000000000001",
  "items": [
    { "tierId": "30000000-0000-4000-8000-000000000001", "qty": 2 },
    { "tierId": "30000000-0000-4000-8000-000000000003", "qty": 3 }
  ],
  "paymentToken": "sim_ok"
}
```

`paymentToken`: any value succeeds; `"fail"`, `"declined"` or `"failure"` simulates a declined payment (`402`).

Seeded IDs:

- Event: `10000000-0000-4000-8000-000000000001` (capacity 650, remaining 650)
- VIP (`30000000-…-0001`, $100), Front Row (`…-0002`, $50), GA (`…-0003`, $10)
- Users: Ava Chen `20000000-…-0001`, Kenji Sato `…-0002`, Zanele Dlamini `…-0003`

Example:

```bash
curl -i -X POST http://localhost:8080/api/bookings \
  -H 'Content-Type: application/json' \
  -H 'X-User-Id: 20000000-0000-4000-8000-000000000001' \
  -H 'Idempotency-Key: demo-'$(date +%s) \
  -d '{
    "eventId": "10000000-0000-4000-8000-000000000001",
    "items": [
      { "tierId": "30000000-0000-4000-8000-000000000001", "qty": 2 },
      { "tierId": "30000000-0000-4000-8000-000000000003", "qty": 3 }
    ]
  }'
```

### Status codes

| Status | Code | Meaning |
|---|---|---|
| `201` | — | `PAID`; items `CONFIRMED`, payment `SUCCEEDED` |
| `400` | `INVALID_REQUEST`, `QUANTITY_LIMIT_EXCEEDED`, `INVALID_TIER`, `USER_REQUIRED`, `INVALID_USER_ID`, `IDEMPOTENCY_KEY_REQUIRED`, `INVALID_IDEMPOTENCY_KEY` | Validation errors |
| `402` | `PAYMENT_FAILED` | Simulated decline; hold released, inventory restored |
| `404` | `EVENT_NOT_FOUND`, `USER_NOT_FOUND`, `BOOKING_NOT_FOUND` | Missing records |
| `409` | `SOLD_OUT`, `IDEMPOTENCY_IN_PROGRESS` | Lost race or concurrent duplicate still running |
| `410` | `HOLD_EXPIRED` | Hold expired before confirm; any charge refunded |
| `422` | `IDEMPOTENCY_KEY_REUSED` | Same key, different payload |

Errors are always shaped as `{"error":{"code":"…","message":"…"}}`.

## Booking flow (concurrency-safe)

1. **Tx1 — reserve** (`reserve`): insert `idempotency_keys` as `IN_PROGRESS` under PK `(user_id, key)` (`ON CONFLICT DO NOTHING`); duplicates replay the stored snapshot or wait for the in-flight request. Then validate the event/tiers and run one atomic conditional decrement on the event's single inventory pool for the total requested quantity across tiers:
   ```sql
   UPDATE events
   SET remaining = remaining - $totalQty, updated_at = now()
   WHERE id = $eventID AND remaining >= $totalQty;
   ```
   Insert `orders` (`PENDING_PAYMENT`), `payments` (`PENDING`) and `order_items` (`HELD`, `expires_at = now() + interval '10 minutes'` from the **DB clock**). Commit — row locks are released before any external call.
2. **Charge** outside the transaction (simulated, provider ref = `sim_<orderId>`, idempotent per order).
3. **Tx2 — confirm** on success: conditional `HELD → CONFIRMED` only while `expires_at > now()`; if all lines transition, mark order `PAID` and payment `SUCCEEDED`, write an `order.paid` outbox event, store the idempotency response snapshot and commit.
4. **Payment failure**: release `HELD → RELEASED` with `events.remaining = remaining + qty` exactly once per conditional transition, mark order `PAYMENT_FAILED` / payment `FAILED`, store the `402` snapshot.
5. **Expiry race after charge** (hold expired before confirm): items become `EXPIRED` with inventory restored, order `EXPIRED`, payment `REFUNDED`, outbox `payment.refunded` + `order.expired`, store the `410` snapshot.
6. **Hold reaper** (`ExpireHoldsOnce`, every `REAPER_INTERVAL`): claims expired `HELD` rows with `FOR UPDATE OF oi SKIP LOCKED`, conditional `HELD → EXPIRED`, restores the owning event's `remaining` once, expires orders with no `HELD` lines left, voids pending payments and completes stale idempotency keys as `410`.

Invariant checked in tests after every scenario:

```
events.remaining = events.capacity − SUM(qty of that event's order_items WHERE status IN ('HELD','CONFIRMED'))
```

`SELECT * FROM event_invariant_violations` must return zero rows.

## Logging & request tracing

Logs are structured with **zap** and written to **stdout and a rotating file** (`logs/backend.log` by default, ignored by git). Dev uses a readable console encoder; production defaults to one JSON object per line.

### Request correlation

- Every request gets/keeps an `X-Request-Id` (honoured if the client sends one, otherwise a UUID).
- The id is **echoed in the response header** `X-Request-Id` and exposed via CORS, so a user-reported failure can be traced by id.
- The request logger stores a request-scoped logger in `context.Context`; handlers, the booking service, SQL logging and panic recovery all log through it. Every line related to a request therefore carries:
  `request_id`, `method`, `path`, `route`, `client_ip`, `user_agent`, `user_id`, `idempotency_key`.
- One `http request` summary line is emitted per request with `status`, `response_bytes` and `latency`: `INFO` for < 400, `WARN` for 4xx (e.g. `409 SOLD_OUT`, `402 PAYMENT_FAILED`), `ERROR` for 5xx.

```json
{"level":"INFO","ts":"...","caller":"api/middleware.go:71","msg":"http request","request_id":"9f0c...","method":"POST","path":"/api/bookings","route":"/api/bookings","client_ip":"127.0.0.1","user_id":"20000000-...","idempotency_key":"demo-1","status":201,"response_bytes":772,"latency":"12.4ms"}
```

### Booking lifecycle events

The service logs each state transition with order/correlation fields (all inheriting `request_id`):

| Event | Level | Key fields |
|---|---|---|
| `booking reserved` | INFO | `order_id`, `user_id`, `event_id`, `idempotency_key`, `total_cents`, `line_items`, `hold_expires_at` |
| `booking confirmed` | INFO | `order_id`, `user_id`, `provider_ref`, `order_status=PAID` |
| `idempotency replay` | INFO | `user_id`, `idempotency_key`, `status` |
| `idempotency key reused with different payload` | WARN | `user_id`, `idempotency_key` |
| `idempotency key still in progress` | WARN | `user_id`, `idempotency_key` |
| `booking rejected: sold out` / `event not found` / `tier not found` / `quantity exceeds per-order limit` | WARN | `event_id`, `tier_code`, `tier_id`, `requested_qty`, … |
| `payment declined; hold released` | WARN | `order_id`, `provider_ref`, `failure_reason`, `payment_status=FAILED` |
| `hold expired before confirm; charge refunded` | WARN | `order_id`, `provider_ref`, `order_status=EXPIRED`, `payment_status=REFUNDED` |
| `hold reaper expired holds` | INFO | `line_items` |
| `hold reaper error` | ERROR | `error` |
| `request failed` (handler 500) | ERROR | `operation`, `error`, plus request fields |
| `health check failed: database unavailable` | ERROR | underlying ping error (public body stays generic `503`) |
| `panic recovered` | ERROR | `panic`, `stack` (returns `500 INTERNAL_ERROR`) |
| `sql error` | ERROR | `error`, `sql`, `rows`, `elapsed` (GORM `ErrRecordNotFound` is not treated as error) |
| `slow sql` | WARN | `sql`, `rows`, `elapsed`, `threshold` (> 200ms) |
| `sql` | DEBUG | every statement when `LOG_LEVEL=debug` |

### Failure investigation tips

- Follow one request: `grep '"request_id":"<id>"' logs/backend.log` (or `jq 'select(.request_id=="<id>")'`).
- Follow one booking: filter by `order_id` or `idempotency_key`.
- Reaper runs leave `hold reaper started` / `expired holds` / `stopped` lines even without an HTTP request (no `request_id`).
- Startup failures (DB connect, migration, logger init) are logged via zap before exiting.
- Log files rotate automatically (lumberjack) so disk usage stays bounded.

## Tests

Requires the podman Postgres container (API tests use `ticket_test_api`, service tests use `ticket_test_service`, seed tests use `ticket_test_seed`, database tests use `ticket_test_db`, helpers use `ticket_test` — so packages can run in parallel).

```bash
make test
make test-race
make coverage        # merged cross-package statement coverage + html profile path
```

Coverage includes:

- Catalog/users/health endpoints
- Booking success + idempotent replay + `GET` booking / user bookings
- Idempotency reuse with a different payload (`422`)
- Concurrent duplicate requests with one key → one order, one charge
- **No oversell under 40 concurrent requests for 10 tickets** → exactly 10 `201`, 30 `409 SOLD_OUT`, remaining `0`, invariant clean
- No oversell when quantity > 1 (6 requests × qty 2 against capacity 5 → 2 succeed, remaining 1)
- Multi-tier booking + atomic rollback when total qty exceeds the event remaining pool
- Payment failure releases inventory, replays `402`, fresh key succeeds
- Validation error matrix (no partial state)
- Reaper expiry is idempotent (second run does not double-restore)
- Hold expiry during charge triggers compensation → `410` + `REFUNDED`
- Reaper ticker loop processes holds, logs and stops on cancel; DB-error logging path
- Idempotency `IN_PROGRESS` timeout (`409`) and caller-context cancellation while waiting
- Handler 5xx/503 error envelopes with an unreachable DB; CORS preflight; non-test router mode
- Seeder idempotency/reset + closed-DB errors; migration idempotency/errors; model table names

## Layout

```
backend/
  cmd/server/main.go              # config, migrate, reaper, graceful shutdown
  cmd/seed/main.go                # standalone seeder CLI (idempotent, optional -reset)
  internal/config/                # env config
  internal/logger/                # zap setup, context logger, GORM SQL logger
  internal/database/              # GORM connect, embedded schema migrations
    migrations/001_init.sql
    migrations/002_drop_tier_event_id.sql
    migrations/003_move_capacity_to_events.sql
  internal/seed/                  # Go/GORM seeding logic + fixed seed IDs
  internal/models/                # GORM models mapped to the schema
  internal/service/               # booking tx, idempotency, payment sim, reaper, catalog
  internal/api/                   # Gin router + handlers + request-ID/zap middleware + tests
  internal/testsupport/           # test DB helpers
  scripts/db-up.sh                # podman Postgres setup
```

## Deliberately out of scope (documented in root DESIGN.md / architecture.html)

Edge cache, admission control / waiting room, inventory sub-buckets (hot-row sharding), multi-region, PgBouncer, outbox consumer workers. The schema and flow leave clear extension points (`inventory_buckets`, outbox polling, idempotency TTL cleanup, reconciliation).
