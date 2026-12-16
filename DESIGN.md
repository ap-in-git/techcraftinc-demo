# Design & Requirements Understanding — Ticket Booking System

> Scope of this document: understand the problem before writing any code.
> It records the mental model, decisions, failure modes and how to react to them.
> No implementation code here — see REQUIREMENTS.md for the source requirements and
> QUESTIONS.md for open clarifications.

---

## 1. What we are actually building

A single "vertical slice" product:

- **Catalog** — one concert event, three tiers: VIP ($100), Front Row ($50), GA ($10),
  and an event-level inventory pool (capacity + remaining).
- **Booking** — a user picks 1+ quantity per tier and submits a booking.
- **Payment (simulated)** — can succeed or fail; no real provider.
- **UI** — clean, functional; shows availability, lets you book, shows the result.
- **Users** — mocked identities; no auth/user management.
- **The hard part** — under concurrent requests, the system must never sell more tickets
  than exist and never double-book, and retries must not double-charge.

Everything else (auth, real payments, multi-region HA, 1M-user infra) is either explicitly
out of scope or asked for as **written design intent in the README**, not implemented.

### The golden rule for this assignment

> The evaluator is grading **judgment and correctness under concurrency**, not feature count.
> Spend effort on the booking invariant + a clear README explaining trade-offs.

---

## 2. Assumptions we start with (until answers arrive)

Recorded here so they can be revisited if `QUESTIONS.md` gets answers.

| # | Ambiguity | Working assumption |
|---|-----------|--------------------|
| 1 | Inventory model | Tier capacity pools (counts), not numbered seats |
| 2 | Holds | Short reservation with TTL during checkout, atomic confirm |
| 3 | Payment | Simulated, synchronous in-request, with visible failure path |
| 4 | Orders | One order can contain multiple tiers |
| 5 | Idempotency | Client sends `Idempotency-Key`; server stores and replays result |
| 6 | Limits | Max N per tier per order (e.g. 6), validated server-side |
| 7 | Event scope | One seeded concert, schema event-scoped |
| 8 | Users | Mock user picker; user id in a header |
| 9 | Seed data | Enough inventory to expose contention (e.g. 50/100/500) |
| 10 | Deployment | Docker Compose locally + README; optional free deploy |
| 11 | Scale/HA/perf | README-only design discussion + runnable race demo script |
| 12 | Currency | USD everywhere, fixed |

If an answer contradicts an assumption, the two most expensive ones to retrofit are **#1
(seats vs pools)** and **#2 (holds vs direct)** — answer those first.

---

## 3. How to start — a repeatable playbook

Most open-ended engineering tasks fail in the same order. Start at the top.

### Step 0 — Extract requirements & unknowns (done)
Turn the PDF into `REQUIREMENTS.md`; turn ambiguities into `QUESTIONS.md`, with fallback
assumptions so work is never blocked on a reply.

### Step 1 — Name the invariants before any schema
Write the properties the system must never violate:

- **I1 — No oversell:** for every tier, `confirmed + held + remaining = capacity`, and `remaining >= 0`.
- **I2 — No double-book:** a unit is sold to at most one order.
- **I3 — Money correctness:** order total is computed server-side from catalog prices, never from the client.
- **I4 — Idempotency:** repeated requests with the same key return the same result and charge once.
- **I5 — Atomicity of multi-tier orders:** all line items succeed or none do.
- **I6 — Hold lifecycle:** a hold is either confirmed, released or expired — exactly once.

These become the concurrency test assertions.

### Step 2 — Sketch the state machine
Order: `DRAFT → PENDING_PAYMENT → PAID` or `FAILED` / `EXPIRED`.
Hold: `HELD → CONFIRMED` or `RELEASED` / `EXPIRED` (never backwards).
Map every API error to a state transition the user can understand.

### Step 3 — Design the contract (data + API) before UI
Agree on the schema and endpoints (Sections 4–5). A UI built against a frozen contract can
be built in parallel with the backend.

### Step 4 — Build and prove the hard part first (vertical slice)
1. Schema + seed.
2. Booking endpoint with the atomic decrement + transaction.
3. A race test that fires many parallel bookings at a small pool and asserts:
   exactly `capacity` succeed, remaining hits 0, never negative.
4. Only then layer: idempotency → holds → simulated payment → UI.

**Why first?** If the invariant holds under parallel requests, the rest is plumbing. If it
doesn't, everything built on top is unsafe. Prove the core in day 1–2, not day 5.

### Step 5 — Build the UI against real states
Catalog → quantity picker → checkout → payment result → confirmation. Every non-happy
state (sold out, conflict, expired hold, payment failed, retry) needs a designed screen.

### Step 6 — README last-but-continuous
Commit small, descriptive commits from commit #1. The README covers: run steps, decisions
and trade-offs, concurrency design, scale/HA/p95 discussion, race-test demo, known limits.

### Step 7 — Timebox and stop
Fixed personal deadline before the real one (e.g. day 4 review, day 5 readme/polish). Do
not start new features after that; spend time on clarity and docs instead.

---

## 4. Domain model (logical)

| Entity | Key fields (mental model) | Notes |
|--------|---------------------------|-------|
| Event | id, name, starts_at, venue, timezone | Single seeded concert; timezone for display |
| TicketTier | id, code (VIP / FRONT_ROW / GA), name, price_cents, capacity, max_per_order | Global pricing, per-order limits and tier quota (50/100/500) |
| inventory_buckets | event_id, tier_id, bucket_no, capacity, remaining | 4 buckets per event×tier; authoritative per-tier inventory counter |
| User | id, display_name | Mocked; no auth |
| Hold | id, user_id, tier_id, qty, status, expires_at | Optional reservation with TTL |
| Order | id, user_id, status, total_cents, idempotency_key | Created in the same transaction as inventory decrement |
| OrderItem | order_id, tier_id, qty, unit_price_cents | Price snapshot at booking time |
| IdempotencyKey | key, user_id, request_hash, status, response_snapshot, created_at | Unique per user+key |
| Payment | id, order_id, status, attempt_ref | Simulated charge; status mirrors provider result |

Design notes:

- `events.capacity` and `events.remaining` both exist so drift is detectable: `booked = capacity - remaining`
  should always match the sum of confirmed order items. A reconciliation check can assert this.
- Money is integer cents everywhere. Never floats.
- Price is snapshotted into order items so a later price change does not rewrite history.
- Store times in UTC; convert to the user's timezone only in the UI.

---

## 5. API contract (shape, not implementation)

| Method & path | Purpose | Errors |
|---------------|---------|--------|
| GET /api/events/:id | Event + tiers + live availability | 404 |
| GET /api/bookings/:id | Booking status/confirmation | 404 |
| POST /api/bookings | Reserve a booking / hold (Idempotency-Key required) → 201 PENDING_PAYMENT + paymentUrl | 400 validation, 404 event/user, 409 sold out/in progress, 422 key reused, 500 |
| POST /api/bookings/:id/payment | Pay a reserved booking (simulated token; state-idempotent) | 200 PAID, 400, 402 payment failed, 403 forbidden, 404, 409 payment in progress/not payable, 410 hold expired, 500 |
| GET /api/users/:id/bookings | "My bookings" for the mock user | 404 |
| Dev-only reset/seed | Restore deterministic demo state | — |

Request body: event id, list of `{tierId, qty}`; user identity via mock header.
Response: order id, status, per-tier line items, total, remaining availability.

Rules baked into the contract:

- Server recomputes total; client-sent prices are ignored.
- Quantities must be positive integers within limits.
- `409` is the normal outcome for a lost race — the UI treats it as "sold out / try again",
  not as a crash.
- Every retry uses the same idempotency key, so the client can safely retry on timeout.

---

## 6. Concurrency — preventing double-booking

### 6.1 The wrong way (and why it seems to work)

Read remaining → check it's enough → subtract in application code → write back.
Under concurrency two requests read the same value and both write back, one overwriting the
other: **lost update → oversell**. It passes every single-user test.

### 6.2 The options

| Option | How it works | Pros | Cons / when to use |
|--------|--------------|------|--------------------|
| Atomic conditional decrement | One SQL statement decrements the tier row only when `remaining >= qty`, returning affected rows. Row lock held by DB for the statement. | Simple, fast, no lost update, no app-side locking | All contention on one row; serializes writes per tier |
| Pessimistic row lock (SELECT FOR UPDATE) | Lock tier row(s), then check + update + insert order in same tx | Works, clear | Easier to misorder locks → deadlock; lock held longer |
| Serializable isolation + retry | DB detects conflicts, app retries | Strong guarantee | Aborts under contention; needs retry policy; easier to reason about in code |
| Optimistic (version column) | Read version, update only if unchanged | Fine for low contention | Retry storms on hot rows |
| Seat rows + unique constraint | One row per seat; state column; constraint prevents duplicates | Required for assigned seating; great UX | More rows, more complex selection |
| Redis / in-memory lock | Distributed lock around the check | Feels distributed | **Wrong source of truth** — expired lock or GC pause double-sells; needs fencing tokens at DB; extra failure mode |

**Chosen default (pools):** a Postgres transaction containing (a) an atomic conditional
decrement per tier, (b) order + item inserts, (c) idempotency record, all committed together.
The database row lock is the actual mutex; the `remaining >= 0` check constraint is the
backstop. **If seats are confirmed instead:** one row per seat + conditional status update
under a unique constraint, selecting seats with row-level locking that skips already-locked
rows.

### 6.3 Multi-tier atomicity and deadlock safety

One order touching VIP and GA must lock both tier rows. If two orders lock them in opposite
order → deadlock. Fix: always process/lock tier rows in a deterministic order (e.g. sorted
by tier id), keep transactions short, and let the API retry once on the DB's deadlock error.
A single-statement conditional update per row, executed in sorted order inside one tx, is
sufficient.

### 6.4 Holds (if we implement reservations)

- Checkout creates holds by decrementing remaining and inserting `HELD` rows with `expires_at`.
- Confirm transitions `HELD → CONFIRMED` with a conditional update that also requires
  `expires_at > now()` — using the **database clock**, never the app server clock.
- Expiry is handled two ways: a periodic reaper releases expired holds (conditional
  `HELD → EXPIRED` + increment back), and reads can lazily treat expired holds as released.
- Releasing is idempotent: the conditional status transition guarantees a hold is released
  once even if two reapers, or a reaper and a confirm, race. Exactly one wins.

### 6.5 What about payment in the middle?

Calling an external payment API **inside** a DB transaction holds row locks for the whole
payment latency — under load that is a serialization point and a connection hog.
Production pattern: **reserve (short tx) → charge (outside tx) → confirm (short tx)**.
If confirm fails because the hold expired meanwhile, refund/void the charge (compensation).

For the assignment, because payment is simulated and effectively instant, charging inside
the transaction is acceptable and much simpler; the README should explain the trade-off and
the production pattern. Make the simulation injectable so failure paths can be demoed.

---

## 7. Idempotency — retries must not double-charge

Flow:

1. Client generates a fresh `Idempotency-Key` per checkout attempt (kept across retries).
2. Server tries to insert a key record unique per (user, key) as `IN_PROGRESS`.
3. If the insert conflicts:
   - `COMPLETED` → return the stored response snapshot (same status and body).
   - `IN_PROGRESS` → the first request is still running; do not charge twice. Return a
     retryable status (e.g. 409/425 with Retry-After) or wait briefly for the result.
   - Request body hash differs from the stored hash → 422 (key reused for a different booking).
4. On completion, store status + response snapshot in the same transaction as the booking.

Why it matters: a client that times out at 499ms (p95 budget!) will retry. Without
idempotency, that retry is a second booking and possibly a second charge.

---

## 8. Race-condition catalogue — symptom → cause → fix

| # | Symptom | Cause | Fix |
|---|---------|-------|-----|
| 1 | More tickets sold than capacity | Check-then-act / lost update | Atomic conditional decrement inside one tx; DB check constraint `remaining >= 0` |
| 2 | Double-click creates two orders | No request de-duplication | Required idempotency key generated per checkout attempt |
| 3 | Retry after timeout double-charges | Server processes both requests | Idempotency record + stored response; provider charge keyed by order |
| 4 | Partial order: VIP booked, GA failed | Separate transactions per tier | One transaction per order; rollback all on any failure |
| 5 | Deadlocks between concurrent multi-tier orders | Tiers locked in different order | Sort tier ids before updating; retry once on deadlock error |
| 6 | Oversell when counter is cached in Redis | Cache treated as truth / race on cache | DB is source of truth; cache only for display reads with short TTL |
| 7 | Hold released while being confirmed | Reaper and confirm race | Conditional state transition (`HELD → CONFIRMED` only if unexpired); exactly one wins |
| 8 | Hold released twice / remaining inflated | Two reapers release the same hold | Conditional transition to `EXPIRED`; increment only on the winning transition |
| 9 | Expiry fires early/late across nodes | App-clock skew | Use database time for `expires_at` checks |
| 10 | User sees "available" then booking returns 409 | Read replica lag or cached availability | Show counts as approximate; handle 409 with a friendly refresh; don't cache writes |
| 11 | Reaper crashes mid-release | Worker died between steps | Idempotent single-transition releases; lease/lock on worker; lazy expiry fallback |
| 12 | Payment succeeds but booking never confirms | Network/DB failure after charge | Provider idempotency + reconciliation job; compensation/refund; outbox for state |
| 13 | Retry storm after a slow response | 50k users retrying at once | Idempotency, rate limits, Retry-After, exponential backoff + jitter in client |
| 14 | Hot tier row becomes bottleneck | All decrement attempts serialize on one row | Bucketed counters (split pool into sub-buckets) or a queue/waiting room; see §10 |
| 15 | Sold out but request still succeeded | Condition used `remaining > 0` instead of `>= qty` | Correct predicate + check constraint + tests with qty > 1 |
| 16 | Client sends negative/huge quantity or fake price | Trusting client input | Server-side validation (positive int, max per order, price from catalog) |
| 17 | Phantom success after client timeout | Server still processing when client gave up | Idempotent retry returns the eventual result; client reconciles by order id |
| 18 | Counter drifts from actual bookings | Denormalized counter bug/manual edit | Invariant check job: `capacity - remaining = sum(confirmed qty)`; alert on drift |

---

## 9. Global users

Requirements only ask for "users can be anywhere, display in USD". Design implications:

- **Currency:** integer cents, USD display, locale-aware formatting on the client
  (grouping/decimals) without changing the underlying amount.
- **Time:** store UTC; render event time in each user's local timezone/timezone name.
- **Latency:** a globally distributed audience means RTT to a single home-region primary
  can eat much of the 500ms budget. Reads of the catalog/availability can be served from
  regional read replicas/CDN edge (briefly stale); writes go to the primary. For a real
  system: write to the nearest region with event-partitioned ownership, or accept that
  writes hit the home region and keep the write path to a single round trip.
- **Fairness:** a global on-sale creates a spike from all timezones at once — a waiting
  room/admissions queue is the usual answer, documented rather than built.

---

## 10. Scaling, availability and performance (written design intent)

Targets: 1M DAU, ~50k concurrent at peak, p95 booking < 500ms, 99.99% availability.
None of this is implemented; the README explains how the design would get there.

### 10.1 Scale & p95 < 500ms

- **Stateless API tier:** horizontally scaled Node instances behind a load balancer, no
  sticky sessions (state lives in the DB / shared cache).
- **Read path:** catalog and availability are read-heavy and cacheable. Cache at the edge/CDN
  and in-process with short TTL (e.g. 1–5s); serve from read replicas. Exact counts are
  advisory — the booking transaction is authoritative.
- **Write path:** keep transactions short and index-aligned (lookup by primary key). Avoid
  external calls inside the transaction in production. Use connection pooling (e.g. PgBouncer)
  so thousands of API workers don't exhaust DB connections.
- **Hot-row contention:** one tier row limits write throughput to the DB's row-update rate.
  Options: split each tier's capacity into N sub-buckets and decrement a random/least-loaded
  bucket atomically; or serialize requests per tier through a queue that batches decrements;
  or admit a controlled number of users at a time via a virtual waiting room and paced tokens.
- **Admissions control:** 50k concurrent users cannot all transact at once; a waiting room
  with a token bucket paced to measured capacity protects the DB and gives predictable p95
  for admitted users.
- **Backpressure & limits:** per-user rate limits, request size limits, timeouts, circuit
  breakers around payment simulation, bounded retries with jitter.
- **Measurement:** define SLOs (success rate, p95/p99 latency, hold expiry rate, queue
  depth); dashboards + alerts. "p95 < 500ms" must be measured at the load profile it refers
  to — state the assumed request mix.

### 10.2 99.99% availability (≈ 52 minutes downtime per year)

- **No single point of failure:** multiple API instances across availability zones, managed
  Postgres with synchronous standby and automated failover, load balancer health checks.
- **Multi-AZ before multi-region:** the DB primary is the only write master; replica serves
  reads and is promoted on failure. Multi-region active-active is explicitly out of scope.
- **Deployments:** rolling/blue-green with health gates; migrations backward-compatible
  (expand/contract) so old and new code can run simultaneously.
- **Graceful degradation:** if booking is down, serve a cached "availability read-only + try
  again" page instead of total failure; payment simulator timeout → clear retry path.
- **Durability & recovery:** automated backups + point-in-time recovery, tested restore
  runbook, idempotency and outbox tables so replays are safe after failover.
- **Error budget & ops:** monitoring, alerting, runbooks, incident process, postmortems.
  Four nines is a process property, not a code property.

### 10.3 Architecture sketch (text)

Client (React/TS) → CDN/edge for static assets + cached catalog reads → Load balancer →
stateless API pods → Postgres primary (writes, single tx for booking) + read replica (catalog
reads) → background worker (hold reaper, reconciliation) → simulated payment module.
Cache layer (in-process/Redis) used only for display reads, never as the inventory source
of truth.

---

## 11. User experience

- **Catalog:** event header, three tier cards with price, remaining count (approximate ok),
  sold-out state, quantity stepper respecting limits.
- **Checkout:** order summary with server-computed total, mock user identity, simulated
  payment choice (success/failure), disabled state while submitting to prevent double-click
  (server-side idempotency is the real protection).
- **Result:** confirmed order with id and line items; failure states explained in plain
  language (sold out, expired reservation, payment declined, network retry).
- **Non-happy paths are the demo:** lost race (409), payment failure (402), hold expiry.
- **Global:** times in user's timezone, USD formatting, responsive layout, keyboard-usable
  controls and sufficient contrast.

---

## 12. Testing strategy

- **Unit:** pricing, quantity validation, state transitions, idempotency hash logic.
- **Integration:** API + real Postgres; multi-tier order; rollback on payment failure.
- **Concurrency (the centerpiece):**
  - N parallel booking attempts for K remaining tickets → exactly K succeed, remaining = 0,
    never negative, no order references a sold-out unit.
  - Concurrent requests with the same idempotency key → one order, one charge, identical
    responses.
  - Multi-tier parallel orders → no deadlocks leaked to clients, all-or-nothing.
  - Hold expiry vs confirm race → exactly one outcome.
- **Invariant checks:** after every test, `capacity - remaining = confirmed qty`, and
  `remaining >= 0`.
- **Load smoke test (optional):** k6/autocannon run to report p95 at a stated concurrency.
- **Bonus value:** the race script is runnable by the evaluator (`npm run test:race`) and
  documented in the README.

---

## 13. Process pitfalls — what usually goes wrong and how to move on

| Pitfall | Why it hurts | How to move on |
|---------|--------------|----------------|
| Building UI/auth/polish before proving the race behavior | Hard part left to day 5; may discover fundamental flaw | Vertical slice: DB + booking + race test first |
| Overengineering (real auth, real payments, k8s, multi-region) | Burns days for zero evaluation credit | Treat non-required items as README design only |
| Gold-plating the UI | "Clean, functional" is the bar | Timebox UI; focus on states + errors |
| No written assumptions; waiting on email answers | Blocks progress or causes rework | Adopt fallbacks, label them in README |
| Late first commit / giant final commit | Guidelines explicitly grade commit history | Commit per logical step from hour one |
| README left for the end | README is a graded deliverable, not an afterthought | Write sections continuously as decisions are made |
| Testing only happy path | Concurrency bug invisible in single-user tests | Parallel test is a day-1 deliverable |
| Holding DB tx during a slow external call | Latency & lock contention at scale | Simulate payment locally; document real pattern |
| Trying to make in-memory store safe | Locking/idempotency harder than DB constraints | Use Postgres transactions |
| Scope creep from open-endedness | Nothing finished well | Freeze scope at day 4; polish and document after |

### Suggested 5-day plan

- **Day 1:** requirements → assumptions → schema → booking transaction + parallel race test.
- **Day 2:** idempotency, simulated payment, holds (if chosen), error semantics.
- **Day 3:** frontend end-to-end against real API, all states; seed/reset tooling.
- **Day 4:** integration/concurrency test suite, load smoke test, refine README decisions and
  trade-offs.
- **Day 5:** README scale/HA/p95/99.99% sections, race demo, polish, final review, submit.
  Buffer for anything slipped.

---

## 14. Open decisions to lock before coding

1. Pools (capacity counts) vs numbered seats → default pools; affects schema + UI heavily.
2. Holds with TTL vs decrement-only-on-success → default holds; simplest correct
   alternative is decrement-inside-transaction on success only.
3. Payment synchronous inside the transaction vs reserve→charge→confirm → default inside tx
   for the sim, documented production pattern.
4. Single event vs multi-event → default single seeded event, event-scoped schema.
5. UI stack choices (build tooling, styling, data fetching) → choose boring, fast-to-build
   options; record the reason in README.
6. Test level → vitest for units, supertest + real Postgres for API, script for races.

Once 1–3 are locked, implementation can start immediately.
