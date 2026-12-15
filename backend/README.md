# Ticket Booking API — Go + Gin + GORM + PostgreSQL

Backend for the concert ticket booking take-home. PostgreSQL runs in a local **podman** container; the Go API applies the SQL migration and seed on startup.

## Stack

- Go 1.25, [Gin](https://github.com/gin-gonic/gin) (HTTP), [GORM](https://gorm.io) (database driver)
- PostgreSQL 16 in podman (`techcraft-postgres`, host port `5433`)
- Inventory is **per tier and bucketed**: `ticket_tiers.capacity` is the tier quota (VIP 50, Front Row 100, GA 500), `inventory_buckets` holds 4 sub-buckets per (event, tier) (source of truth for `remaining`), and `booking_allocations` records which bucket(s) each order item consumed — migrations `001`–`006`. Event capacity/remaining are derived sums; tiers are global (no `event_id`, unique `code`).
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
| `DB_MAX_OPEN_CONNS` | `25` | Max open Postgres connections (`database/sql` pool); raise for high-concurrency read/write runs |
| `DB_MAX_IDLE_CONNS` | `10` | Max idle connections kept in the pool |

## API

Base URL: `http://localhost:8080`

| Method | Path | Notes |
|---|---|---|
| GET | `/healthz` | DB ping (`200` / `503`) |
| GET | `/api/events` | All events with global tiers and event-level capacity/remaining |
| GET | `/api/events/:id` | One event with tiers and availability |
| GET | `/api/users` | Mock users for the picker |
| GET | `/api/users/:id/bookings` | Bookings for a mock user |
| GET | `/api/bookings/:id` | Booking with items + payment (current state) |
| POST | `/api/bookings` | **Reserve** tickets → `201 PENDING_PAYMENT` + `paymentUrl` (no charge) |
| POST | `/api/bookings/:id/payment` | **Pay** a reservation (`paymentToken` optional) → `200 PAID` / `402` / `410` |

### Step 1 — reserve: `POST /api/bookings`

Headers:

- `X-User-Id: <mock user uuid>` — required
- `Idempotency-Key: <client-generated string ≤ 128 chars>` — required; same key + same payload replays the stored `201 PENDING_PAYMENT` snapshot; same key + different payload → `422`
- `Content-Type: application/json`

Body:

```json
{
  "eventId": "10000000-0000-4000-8000-000000000001",
  "items": [
    { "tierId": "30000000-0000-4000-8000-000000000001", "qty": 2 },
    { "tierId": "30000000-0000-4000-8000-000000000003", "qty": 3 }
  ]
}
```

Response `201 Created`: a `BookingResponse` with `status: "PENDING_PAYMENT"`, items `HELD`, `payment.status: "PENDING"`, `expiresAt` 10 minutes ahead, and
`paymentUrl: "/api/bookings/<id>/payment"` — the client redirects/posts there next.

Seeded IDs:

- Event: `10000000-0000-4000-8000-000000000001` (total capacity 650 = sum of tiers)
- VIP (`30000000-…-0001`, $100, 50 available), Front Row (`…-0002`, $50, 100 available), GA (`…-0003`, $10, 500 available)
- Users: Ava Chen `20000000-…-0001`, Kenji Sato `…-0002`, Zanele Dlamini `…-0003`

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

### Step 2 — pay: `POST /api/bookings/:id/payment`

Headers: `X-User-Id` (must own the booking), `Content-Type: application/json` (optional body).
Body: `{"paymentToken": "sim_ok"}` (optional; any value succeeds; `"fail"`, `"declined"` or `"failure"` simulates a decline → `402`).

```bash
curl -i -X POST http://localhost:8080/api/bookings/<booking-id>/payment \
  -H 'Content-Type: application/json' \
  -H 'X-User-Id: 20000000-0000-4000-8000-000000000001' \
  -d '{}'
```

Idempotent by booking state: paying an already-`PAID` booking returns `200` with the same booking (no second charge); a `PAYMENT_FAILED` booking returns `402`; an `EXPIRED` booking returns `410`; concurrent payment attempts for one booking are serialized and losers poll for the winner's outcome (or `409 PAYMENT_IN_PROGRESS` after 1.5s).

### Status codes

| Status | Code | Meaning |
|---|---|---|
| `200` | — | Payment succeeded (`PAID`, items `CONFIRMED`, payment `SUCCEEDED`) or booking already paid |
| `201` | — | Reservation held (`PENDING_PAYMENT`, items `HELD`, payment `PENDING`, `paymentUrl`) |
| `400` | `INVALID_REQUEST`, `QUANTITY_LIMIT_EXCEEDED`, `INVALID_TIER`, `USER_REQUIRED`, `INVALID_USER_ID`, `IDEMPOTENCY_KEY_REQUIRED`, `INVALID_IDEMPOTENCY_KEY` | Validation errors |
| `402` | `PAYMENT_FAILED` | Simulated decline; hold released, inventory restored; replay on a failed booking |
| `403` | `FORBIDDEN` | Payment attempted by a different user than the booking owner |
| `404` | `EVENT_NOT_FOUND`, `USER_NOT_FOUND`, `BOOKING_NOT_FOUND` | Missing records |
| `409` | `SOLD_OUT`, `IDEMPOTENCY_IN_PROGRESS`, `PAYMENT_IN_PROGRESS`, `BOOKING_NOT_PAYABLE` | Lost race, concurrent duplicate/payment still running, non-payable state |
| `410` | `HOLD_EXPIRED` | Hold expired before/while paying; no charge, or charge refunded |
| `422` | `IDEMPOTENCY_KEY_REUSED` | Same creation key, different payload |

Errors are always shaped as `{"error":{"code":"…","message":"…"}}`.

## Booking flow (concurrency-safe, two-step)

### Reserve — `POST /api/bookings`

1. **Fast path — idempotency + read-only availability precheck** (`CreateBooking`): one query checks both user existence and any existing `idempotency_keys` row; a stored snapshot is replayed immediately (even after sell-out) and a hash mismatch returns `422`. For a new key, a single read-only query loads event/tiers, per-order limits and `SUM(inventory_buckets.remaining)` per tier; if any tier is short it returns `409 SOLD_OUT` **without opening a transaction or writing/rolling back rows**. Only requests that may succeed proceed to the reservation transaction.

2. **Tx1 — reserve** (`reserve`): insert `idempotency_keys` as `IN_PROGRESS` under PK `(user_id, key)` (`ON CONFLICT DO NOTHING`); duplicates replay the stored snapshot or wait for the in-flight request. Validate the event/tiers (and re-check current availability before inserts), then insert `orders` (`PENDING_PAYMENT`), `payments` (`PENDING`) and one `order_items` row per tier (`HELD`, `expires_at = now() + interval '10 minutes'` from the **DB clock**). For each item, allocate its `qty` from that tier's 4 `inventory_buckets` (`event_id = ? AND tier_id = ?`):
   - **Fast path:** pick a random bucket and atomically take the whole qty:
     ```sql
     UPDATE inventory_buckets
     SET remaining = remaining - $qty, updated_at = now()
     WHERE id = $bucketID AND tier_id = $tierID AND remaining >= $qty;
     ```
   - **Fallback:** if no single bucket in that tier has enough, split across that tier's buckets in canonical `bucket_no` order (still atomic conditional updates). Record every take in `booking_allocations(order_item_id, bucket_id, qty)`.
   - If any item cannot be satisfied (that tier is sold out), the whole transaction rolls back (`409 SOLD_OUT`) — no partial decrements.

   In the same transaction build the `201 PENDING_PAYMENT` response (with `paymentUrl`) and store it as the idempotency snapshot. Commit — row locks are released. **No payment is charged here.**

### Pay — `POST /api/bookings/:id/payment`

3. **Validate + claim**: load the booking, require `X-User-Id` = owner (`403` otherwise), reject terminal states (already `PAID` → `200`, `PAYMENT_FAILED` → `402`, `EXPIRED` → `410`, `CANCELLED` → `409`). Atomically claim the single payment row `PENDING → PROCESSING` and verify the hold is unexpired; if the hold already elapsed, roll back the claim, release the reservation without charging (`payments VOIDED`, order/items `EXPIRED`, inventory restored) and return `410`. Losing concurrent payment requests poll for the winner's outcome (`409 PAYMENT_IN_PROGRESS` after 1.5s).
4. **Charge outside the transaction** (simulated, provider ref = `sim_<orderId>`, idempotent per order).
5. **Success — Tx2 confirm**: conditional `HELD → CONFIRMED` only while `expires_at > now()`; if all lines transition, mark order `PAID` + `paid_at`, payment `PROCESSING → SUCCEEDED` + `provider_ref`, write `order.paid` outbox, commit → `200 BookingResponse`.
6. **Decline**: release `HELD → RELEASED` (`booking_allocations` restored into their exact buckets once per winning conditional transition), order `PAYMENT_FAILED`, payment `PROCESSING → FAILED` + `failure_reason`, outbox `order.payment_failed`, commit → `402`.
7. **Expiry race after charge** (hold expired before confirm): items `EXPIRED` with bucket allocations restored, order `EXPIRED`, payment `PROCESSING → REFUNDED`, outbox `payment.refunded` + `order.expired`, commit → `410`.
8. **Hold reaper** (`ExpireHoldsOnce`, every `REAPER_INTERVAL`): claims expired `HELD` rows with `FOR UPDATE SKIP LOCKED`, conditional `HELD → EXPIRED`, restores each item's bucket allocations once (ordered by `event_id, bucket_no` to avoid deadlocks), expires orders with no `HELD` lines left, voids `PENDING` payments / refunds `PROCESSING` payments, and completes stale `IN_PROGRESS` idempotency keys as `410`.

Invariant checked in tests after every scenario:

For every event × tier:
```
SUM(inventory_buckets.capacity)  = ticket_tiers.capacity
SUM(inventory_buckets.remaining) = ticket_tiers.capacity − SUM(active order_items.qty for that tier, status HELD/CONFIRMED)
SUM(inventory_buckets.remaining) = SUM(inventory_buckets.capacity) − SUM(active booking_allocations.qty)
SUM(active order_items.qty)      = SUM(active booking_allocations.qty)
```
Event totals (capacity/remaining) are sums across all tiers. `SELECT * FROM event_invariant_violations` must return zero rows. Each bucket also has `CHECK (remaining >= 0)` and `CHECK (remaining <= capacity)`; tiers have `CHECK (capacity > 0)`. Each new event × tier automatically gets 4 buckets via triggers (`events_create_buckets`, `ticket_tiers_create_buckets`), splitting the tier capacity evenly with the remainder to the first buckets (seed: VIP 50 → 13/13/12/12, Front Row 100 → 25×4, GA 500 → 125×4).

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
- Reserve → `201 PENDING_PAYMENT` + `paymentUrl`; pay route → `200 PAID`; creation-key replay returns the original reservation snapshot; `GET` booking / user bookings
- Payment route validation, ownership (`403`), malformed body/booking id
- Idempotency reuse with a different payload (`422`)
- Concurrent duplicate creation requests with one key → one reservation
- **No oversell under 40 concurrent reserve requests for 10 tickets** → exactly 10 `201`, 30 `409 SOLD_OUT`, remaining `0`, invariant clean
- No oversell when quantity > 1 (6 requests × qty 2 against capacity 5 → 2 succeed, remaining 1)
- Multi-tier reserve + pay + atomic rollback when total qty exceeds the event bucket pool
- Bucket split fallback (qty larger than any single bucket splits across buckets; decline restores exact buckets)
- Payment decline releases inventory, replays `402` on the failed booking, fresh reservation succeeds
- Concurrent payment attempts for one booking → exactly one provider charge, one consistent final state
- Hold elapsed before payment → `410` + `VOIDED` without charging; hold expiry during charge → `410` + `REFUNDED`
- Reaper expiry is idempotent (second run does not double-restore)
- Reaper ticker loop processes holds, logs and stops on cancel; DB-error logging path
- Idempotency `IN_PROGRESS` timeout (`409`) and caller-context cancellation while waiting
- Handler 5xx/503 error envelopes with an unreachable DB; CORS preflight; non-test router mode
- Seeder idempotency/reset + closed-DB errors; migration idempotency/errors; model table names

## Stress test (simple script — curl + xargs, no extra tools)

With the API running (`make run`), run:

```bash
./scripts/stress.sh                 # all 3 scenarios, resets the dev DB between them
MODE=oversell ./scripts/stress.sh   # oversell race only
MODE=idempotency ./scripts/stress.sh
MODE=throughput ./scripts/stress.sh
CONCURRENCY=100 EXTRA=200 THROUGHPUT_N=500 ./scripts/stress.sh
RESET=0 BASE=http://other-host:8080 ./scripts/stress.sh   # don't reset the DB
```

What it checks:

1. **Oversell race** — fires `capacity + EXTRA` unique-key reservations in parallel; expects exactly `capacity` × `201` and `EXTRA` × `409 SOLD_OUT`, `remaining = 0`.
2. **Idempotency storm** — `IDEMPOTENCY_N` parallel requests with the same user + key; expects one distinct booking id, one user booking, and `remaining` down by exactly 1.
3. **Throughput / latency** — `THROUGHPUT_N` parallel unique reservations within capacity; reports status codes, p50/p95/p99/max latency, wall time and req/s.

Config env: `BASE`, `EVENT`, `GA_TIER`, `USER_ID`, `CONCURRENCY` (default 50), `EXTRA` (default 100), `IDEMPOTENCY_N` (100), `THROUGHPUT_N` (300), `MODE` (`all|oversell|idempotency|throughput`), `RESET` (`1|0`).

Local baseline (Apple Silicon laptop, API + podman Postgres, 50-way curl concurrency, `LOG_LEVEL=warn`): oversell 750 requests vs 650 tickets → 650×201 / 100×409, p95 ~167ms, ~360 req/s; idempotency 100 concurrent retries → one booking; throughput 300 reservations → p95 ~148ms, ~337 req/s. Numbers are machine-dependent.

### 50k-user load test (`cmd/loadtest`)

For larger runs use the stdlib-only Go load generator (`cmd/loadtest`, no external load-test libraries):

```bash
# 1. optional: create 50,000 mock users + ID file for unique X-User-Id per request
go run ./cmd/seed -reset
podman exec techcraft-postgres psql -U ticket -d ticket_booking -qAt \
  -c "INSERT INTO users (display_name) SELECT 'Load User ' || g FROM generate_series(1,50000) g;"
podman exec techcraft-postgres psql -U ticket -d ticket_booking -qAt \
  -c "SELECT id FROM users WHERE display_name LIKE 'Load User %' ORDER BY created_at, id" > /tmp/load_users.txt

# 2. run server with request logs quiet
PORT=8080 APP_ENV=production LOG_LEVEL=error LOG_FILE=off go run ./cmd/server

# 3. fire 50,000 unique-user reservation attempts
go run ./cmd/loadtest -requests 50000 -concurrency 1000 \
  -users-file /tmp/load_users.txt -key-prefix load50k -timeout 30s
```

Optimized result (current per-tier schema, GA quota 500; Apple Silicon, API + podman Postgres 5 CPU / 8 GB, 1,000 in-flight, request logging disabled, pool `DB_MAX_OPEN_CONNS=80` / `DB_MAX_IDLE_CONNS=40`, loadtest retries transient resets with the same Idempotency-Key):

```bash
DB_MAX_OPEN_CONNS=80 DB_MAX_IDLE_CONNS=40 \
  PORT=8080 APP_ENV=production LOG_LEVEL=error LOG_FILE=off RUN_REAPER=false go run ./cmd/server
go run ./cmd/loadtest -requests 50000 -concurrency 1000 \
  -users-file /tmp/load_users.txt -key-prefix load50k -timeout 30s -progress 2s
```

- 50,000 requests (50,000 unique users) in **7.72s** → **~6,481 req/s**
- **500 × 201** (GA quota reserved) · **49,500 × 409** (sold out) · 621 transient `connection_reset` events retried with the same `Idempotency-Key` → **0 final client errors**, no 5xx
- latency: avg 153ms · p50 112ms · **p95 362ms** (&lt; 500ms target) · p99 1.187s · max 2.544s
- DB after: exactly 500 orders, 500 order items, 500 idempotency keys; GA remaining 0, event remaining 150 (VIP 50 + Front Row 100); `event_invariant_violations` 0 → no oversell and retries idempotent.

What made the difference (previous baseline was p95 2.017s, ~1,157 req/s, pool 25):

1. **Read-only sold-out fast path** — sold-out requests now execute two plain SELECTs (combined user+idempotency check, single event/tier/bucket-sum query) and return 409 with no transaction, inserts, bucket update attempts or rollback. The atomic conditional bucket `UPDATE` inside the transaction remains authoritative.
2. **Configurable DB pool** (`DB_MAX_OPEN_CONNS` / `DB_MAX_IDLE_CONNS`) — 80/40 instead of hardcoded 25/10 prevents sold-out checks from queueing behind 25 connections.
3. **In-transaction availability check before inserts** — requests that slip through the precheck during a sell-out wave fail before inserting order/payment/items.
4. **Retry-safe load generator** — transient TCP resets (burst dialing against the macOS 128 accept backlog) are retried up to twice with the same `Idempotency-Key`; the DB still ends with one order per successful key.

Remaining scale notes for the real 50k-simultaneous / 99.99% target:

1. **Single API + single Postgres** here; production needs stateless API pods behind a LB, Postgres multi-AZ + replicas, PgBouncer transaction pooling, admission control/waiting room and edge read caching as described in `architecture.html`/`DESIGN.md`.
2. **True 50k simultaneous connections from one host is not practical locally** (macOS ephemeral port range ~16k, accept backlog 128); "50,000 users" means 50,000 unique users/requests with up to 1,000 in-flight. Use multiple client hosts or a distributed load test behind an LB.
3. **Success-path capacity at 50k orders is not measured** — GA quota 500 means only 500 requests took the full write path; raise quotas/buckets (or use multiple events/tiers) and add a mixed reserve+pay scenario to measure write-heavy throughput.
4. **Logging was disabled** (`LOG_LEVEL=error LOG_FILE=off`); at production volume sample INFO logs or ship asynchronously.

Historical baseline (pre-optimization, event-level 650 capacity, pool fixed at 25, no precheck): 43.2s (~1,157 req/s), 650×201 / 49,324×409, 26 resets, p50 720ms, p95 2.017s, p99 2.818s — see the root `stress-report.html` for full charts and comparison.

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
    migrations/004_payment_processing_status.sql
    migrations/005_bucketing.sql
    migrations/006_per_tier_inventory.sql
  internal/seed/                  # Go/GORM seeding logic + fixed seed IDs
  internal/models/                # GORM models mapped to the schema
  internal/service/               # booking tx, bucket allocation, idempotency, payment sim, reaper, catalog
  internal/api/                   # Gin router + handlers + request-ID/zap middleware + tests
  internal/testsupport/           # test DB helpers
  scripts/db-up.sh                # podman Postgres setup
```

## Deliberately out of scope (documented in root DESIGN.md / architecture.html)

Edge cache, admission control / waiting room, inventory sub-buckets (hot-row sharding), multi-region, PgBouncer, outbox consumer workers. The schema and flow leave clear extension points (`inventory_buckets`, outbox polling, idempotency TTL cleanup, reconciliation).
