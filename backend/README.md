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
go run ./cmd/server         # migrates then starts API on :8080
go run ./cmd/reaper         # standalone hold-expiry worker (separate terminal/process)
```

Or with the Makefile: `make db-up && make seed && make run` and `make reaper`.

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
| `REAPER_INTERVAL` | `5s` | Reaper tick interval (used by `cmd/reaper`) |
| `RUN_OUTBOX` | `true` | Run the background outbox dispatcher |
| `OUTBOX_INTERVAL` | `5s` | Outbox worker tick interval |
| `APP_ENV` | `development` | Set `production` for JSON default log format + Gin release mode |
| `LOG_LEVEL` | `info` | `debug` / `info` / `warn` / `error` |
| `LOG_FORMAT` | `console` (`json` in production) | `console` or `json` |
| `LOG_FILE` | `logs/backend.log` | Rotating file (50 MB × 7 backups, 30 days, gzip). `-` / `off` / `none` disables file output |
| `DB_MAX_OPEN_CONNS` | `25` | Max open Postgres connections (`database/sql` pool); raise for high-concurrency read/write runs |
| `DB_MAX_IDLE_CONNS` | `10` | Max idle connections kept in the pool |

## API

See [API.md](./API.md) for the full route list, request/response details, status codes and booking flow.

## Scaling, availability and performance (design intent)

Targets: **~1,000,000 DAU**, **~50,000 concurrent users** at peak, **booking p95 < 500ms**, and **99.99% availability** (~52 minutes downtime per year). The correctness core in this repo is implemented and tested on a single API + single Postgres node; the items below describe how the same design scales out. Nothing here is a substitute for the transactional guarantees already in code.

### What the current design already does for scale

- **Stateless API tier:** `cmd/server` keeps no session state; any API instance can serve any request. Identity is just the `X-User-Id` header, so multiple instances can sit behind a load balancer with no sticky sessions.
- **Bucketed inventory instead of one hot counter:** each event × tier has 4 `inventory_buckets` rows (`inventory_buckets` is the source of truth; `booking_allocations` records exactly which buckets each order item consumed). A reservation atomically decrements a bucket with `UPDATE ... WHERE remaining >= qty`, trying a random start bucket first to spread lock contention, then splitting across buckets in canonical `bucket_no` order if needed. `CHECK (remaining >= 0)` and the invariant views catch drift.
- **Short, lock-minimal transactions:** reserve inserts order/payment/items and allocates buckets in one short transaction; payment is charged outside the transaction and confirmed with a conditional update while the hold is unexpired; stale payment processing is bounded by a 2-minute lease and can be reclaimed.
- **Read-only sold-out fast path:** most requests during a sell-out wave are rejected with two plain `SELECT`s before opening a transaction or writing/rolling back rows.
- **Idempotency:** `(user_id, key)` primary key, request-hash check (`422` on payload mismatch), stored `201` replay snapshot, 24-hour TTL enforced on lookup/reuse, expired-row purge in the reaper.
- **Workers separate from the request path:** the hold reaper is its own `cmd/reaper` process (`FOR UPDATE SKIP LOCKED`, conditional transitions, allocation restore exactly once); the outbox dispatcher uses `FOR UPDATE SKIP LOCKED`; multiple replicas of either worker are safe because each transition is conditional and row-locked.
- **Configurable DB pool** (`DB_MAX_OPEN_CONNS` / `DB_MAX_IDLE_CONNS`), HTTP read/write/idle timeouts, 64 KiB request body limit, and serialized migrations via PostgreSQL advisory lock (`pg_advisory_lock`).
- **Invariant checks:** `event_invariant_violations` verifies bucket capacity/remaining against active items and allocations; tests assert it after every scenario.

### Read path and global users

- Serve the React/TS static assets from a **CDN/edge**.
- Catalog and availability are read-heavy and cacheable: put a short-TTL cache (in-process and/or Redis) in front of `GET /api/events*`, with TTL around 1–5s and invalidation on reserve/expiry if tighter freshness is wanted. Also serve catalog reads from **Postgres read replicas**.
- Cached `remaining` counts are advisory UI data only; the transactional bucket update is authoritative. A few seconds of staleness is acceptable if the UI reveals sold-out/held states on submit.
- **Global latency:** store all money as integer cents (USD) and timestamps as `timestamptz`/UTC; render event time in the user's timezone on the client. A global audience means RTT to a single primary can consume much of the 500ms budget: terminate TLS at the edge, serve reads regionally (CDN/replicas), and keep write transactions to a small number of indexed round trips. If true multi-region writes are required later, partition ownership by event/region or route writes to a home region with an explicit consistency story.
- **Global on-sale spike:** traffic arrives from all timezones at once. Protect the write path with a **virtual waiting room / admission control** (see below) rather than letting 50k users all hit Postgres simultaneously.

### Write path and hot rows

- The 4-bucket split is the local scale shell; at higher write rates increase buckets per event × tier (for example 32–128) so concurrent reservations serialize on different rows. The allocator already chooses a random start bucket and preserves canonical lock ordering for cross-bucket splits.
- If a single tier still becomes a hot key, options are: a queue that batches/serializes decrements per event × tier, larger bucket counts, or sharded counters reconciled by the invariant view. Keep the same rule: the booking transaction (not a cache or queue estimate) is the source of truth.
- Use **PgBouncer** (transaction pooling) in front of Postgres and size each API pod's pool to the DB connection budget so many pods do not exhaust `max_connections`.
- Keep transactions short and indexed: lookups are by primary key or indexed `(user_id, created_at)`, `order_id`, `(event_id, tier_id)` paths; never hold a transaction open across payment provider calls. This repo already charges outside the transaction and uses `SKIP LOCKED` workers.
- Partition/archive high-volume tables (`orders`, `order_items`, `outbox_events`, `idempotency_keys`) by time or event when row counts grow; retain the 24h idempotency TTL purge and outbox retention cleanup.
- **Backpressure:** per-user/IP rate limits at the edge, bounded request bodies/timeouts (already enforced in-process), bounded retries with jitter, and circuit breakers around the payment provider.

### Payments at scale

- The local `SimulatedPayment` is synchronous and idempotent (`sim_<orderId>`). In production, use provider-hosted payment intents/tokens with an idempotency key derived from the order/payment claim, never charge inside a DB transaction, and accept/verify signed provider webhooks for the final state.
- Reconciliation jobs should resolve any stale `PROCESSING` payments or `REFUNDED` compensation paths using the outbox and provider state. The lease + conditional-transition design here is the same shape a real provider integration needs; keep provider calls idempotent per payment/order.

### Workers and asynchronous work

- Run the hold reaper as a dedicated deployment (`cmd/reaper`, already separate) with replicas; it is safe concurrently because it claims expired `HELD` rows with `FOR UPDATE SKIP LOCKED` and only restores allocations on the winning conditional transition.
- Run the outbox dispatcher as its own worker deployment when multiple API replicas exist; it is already concurrency-safe via `SKIP LOCKED`, marks `processed_at`/`attempts`, and purges old processed rows. In production, replace the logged delivery with a broker/webhook publisher, add retries/backoff and a dead-letter path using `attempts`/`last_error`.
- Keep migrations in a one-shot release step (or rely on the advisory lock for startup races) using backward-compatible **expand/contract** migrations so old and new API versions can run simultaneously during rolling deploys.

### Admission control, waiting rooms and SLOs

- **50k concurrent users cannot all transact at once.** Put a virtual waiting room in front of the write API: issue paced admission tokens based on measured Postgres/API capacity, show queue position/ETA, and let admitted users complete reserve/pay at a predictable p95. Keep the queue state outside the booking DB or in a lightweight shared store.
- Define SLOs and alert on them: HTTP success/error rate (separate `409 SOLD_OUT`, `402 PAYMENT_FAILED`, `410 HOLD_EXPIRED`, `5xx`), reserve/pay p50/p95/p99, DB pool saturation, lock wait/deadlock counts, replication lag, reaper lag (expired holds unprocessed age), outbox lag, idempotency conflicts, and availability. Measure p95 at a stated request mix and admitted-vs-queued latency.
- Structured request logs with `X-Request-Id` (already emitted) plus metrics/traces make a single booking traceable end-to-end across API pods and workers.

### 99.99% availability (~52 minutes downtime/year)

Four nines is mostly an operational property, not a code property:

- **No single point of failure:** multiple stateless API pods spread across availability zones behind a load balancer with health checks (`/healthz` checks DB connectivity), managed Postgres with a synchronous standby and automated failover, and redundant workers.
- **Multi-AZ before multi-region:** the primary remains the single write master; a standby handles failover and read replicas serve catalog/read traffic. Active-active multi-region writes are deferred until event-partitioned ownership or conflict handling is designed.
- **Deployments:** rolling/blue-green deploys with readiness/liveness gates, backward-compatible migrations, graceful shutdown (`cmd/server` already drains HTTP on SIGTERM), and the reaper/outbox as independently scalable processes.
- **Graceful degradation:** if booking writes are unavailable, serve cached read-only catalog/availability and a clear "try again" state instead of a blank failure; if the payment provider is slow or down, fail fast with a retry path and idempotent retries rather than double-charging. The UI already handles lost races (`409`), declines (`402`), and expired holds (`410`).
- **Durability and recovery:** automated backups + point-in-time recovery, tested restore runbooks/failover drills, idempotency keys and outbox rows so retries/replays after failover are safe, and invariant/reconciliation jobs to detect drift (`event_invariant_violations`, outbox lag, stale `PROCESSING` payments).
- **Operations:** error budgets, dashboards, paging/alerts, runbooks, incident/postmortem process, and capacity planning/load tests in a production-like environment. Local single-node performance numbers are not a claim of 99.99% availability.

### Production topology sketch

```text
Client (React/TS)
  |
  v
CDN / edge cache (static assets + short-TTL catalog reads)
  |
  v
Load balancer (admission control / waiting room for on-sale waves)
  |
  +--> stateless API pods (cmd/server, N replicas, bounded DB pools)
  |        |
  |        v
  |    PgBouncer --> Postgres primary (writes + booking transaction)
  |                       |-- synchronous standby (automated failover)
  |                       +-- read replicas (catalog / read queries)
  |
  +--> worker pods: cmd/reaper (hold expiry + idempotency purge)
  |                  outbox dispatcher (SKIP LOCKED)
  |                  reconciliation jobs
  |
  +--> payment provider (simulated locally; real provider with idempotent intents + webhooks in production)
```

### Deliberately not implemented locally

Edge cache/CDN, waiting room/admission control, Postgres multi-AZ/replicas/PgBouncer, multi-region write ownership, external outbox broker delivery, and real payment provider integration are documented above as production scale-out work. Implemented in this repo are the correctness core, bucketed inventory, idempotency/TTL, short transactions, payment lease, standalone reaper, outbox dispatcher, advisory-locked migrations, and hardened HTTP/DB settings.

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

See [LOGGING.md](./LOGGING.md) for the full list of lifecycle events, levels and key log fields.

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

### Code coverage

Coverage is generated on demand by `make coverage` (`scripts/coverage.sh`) — there is no checked-in coverage report file. The script runs each `internal/*` package's tests with `-coverpkg=./internal/...` and merges the cross-package profiles into `/tmp/ticket_booking_coverage.out`:

```bash
make coverage
# generate browsable HTML from the merged profile:
go tool cover -html=/tmp/ticket_booking_coverage.out
```

Latest local coverage report (requires the podman Postgres container to be running):

| Package | Covered / Total statements | Coverage |
|---|---:|---:|
| `internal/api` | 161 / 181 | 89.0% |
| `internal/database` | 36 / 61 | 59.0% |
| `internal/logger` | 57 / 58 | 98.3% |
| `internal/models` | 8 / 8 | 100.0% |
| `internal/seed` | 13 / 16 | 81.2% |
| `internal/service` | 598 / 744 | 80.4% |
| `internal/testsupport` | 37 / 43 | 86.0% |
| **Total** | **910 / 1111** | **81.9%** |

Note: `cmd/*` and `internal/config` are not part of the current `scripts/coverage.sh` package list.

## Layout

```
backend/
  cmd/server/main.go              # config, migrate, outbox worker, graceful shutdown
  cmd/reaper/main.go              # standalone hold-expiry worker process
  cmd/seed/main.go                # standalone seeder CLI (idempotent, optional -reset)
  internal/config/                # env config
  internal/logger/                # zap setup, context logger, GORM SQL logger
  internal/database/              # GORM connect, embedded schema migrations
  internal/seed/                  # Go/GORM seeding logic + fixed seed IDs
  internal/models/                # GORM models mapped to the schema
  internal/service/               # booking tx, bucket allocation, idempotency, payment sim, reaper, catalog
  internal/api/                   # Gin router + handlers + request-ID/zap middleware + tests
  internal/testsupport/           # test DB helpers
  scripts/db-up.sh                # podman Postgres setup
```

## Deliberately out of scope

See [Scaling, availability and performance (design intent)](#scaling-availability-and-performance-design-intent) above for what is implemented locally versus the production scale-out design. Short version: edge cache, waiting room/admission control, Postgres HA/read replicas/PgBouncer, multi-region writes, external outbox delivery targets, and real payment integration are design-only here; the code leaves extension points (`inventory_buckets`, outbox polling, reconciliation, idempotency TTL cleanup).
