# API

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

## Step 1 — reserve: `POST /api/bookings`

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

## Step 2 — pay: `POST /api/bookings/:id/payment`

Headers: `X-User-Id` (must own the booking), `Content-Type: application/json` (optional body).
Body: `{"paymentToken": "sim_ok"}` (optional; any value succeeds; `"fail"`, `"declined"` or `"failure"` simulates a decline → `402`).

```bash
curl -i -X POST http://localhost:8080/api/bookings/<booking-id>/payment \
  -H 'Content-Type: application/json' \
  -H 'X-User-Id: 20000000-0000-4000-8000-000000000001' \
  -d '{}'
```

Idempotent by booking state: paying an already-`PAID` booking returns `200` with the same booking (no second charge); a `PAYMENT_FAILED` booking returns `402`; an `EXPIRED` booking returns `410`; concurrent payment attempts for one booking are serialized and losers poll for the winner's outcome (or `409 PAYMENT_IN_PROGRESS` after 1.5s).

## Status codes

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
8. **Hold reaper** (`ExpireHoldsOnce`, every `REAPER_INTERVAL`): claims expired `HELD` rows with `FOR UPDATE SKIP LOCKED`, conditional `HELD → EXPIRED`, restores each item's bucket allocations once (ordered by `event_id, bucket_no` to avoid deadlocks), expires orders with no `HELD` lines left, voids `PENDING` payments / refunds `PROCESSING` payments, completes stale `IN_PROGRESS` idempotency keys as `410`, and purges expired idempotency keys.
9. **Outbox worker** (`ProcessOutboxOnce`, every `OUTBOX_INTERVAL`): claims ready outbox rows with `FOR UPDATE SKIP LOCKED`, marks them processed, logs delivery, and deletes processed rows older than 7 days.
10. **Payment lease**: `claimPayment` sets `payments.processing_lease_until = now() + 2 minutes`; a retry may reclaim a `PROCESSING` payment once its lease has expired (covers a crash after claim).

Invariant checked in tests after every scenario:

For every event × tier:
```
SUM(inventory_buckets.capacity)  = ticket_tiers.capacity
SUM(inventory_buckets.remaining) = ticket_tiers.capacity − SUM(active order_items.qty for that tier, status HELD/CONFIRMED)
SUM(inventory_buckets.remaining) = SUM(inventory_buckets.capacity) − SUM(active booking_allocations.qty)
SUM(active order_items.qty)      = SUM(active booking_allocations.qty)
```
Event totals (capacity/remaining) are sums across all tiers. `SELECT * FROM event_invariant_violations` must return zero rows. Each bucket also has `CHECK (remaining >= 0)` and `CHECK (remaining <= capacity)`; tiers have `CHECK (capacity > 0)`. Each new event × tier automatically gets 4 buckets via triggers (`events_create_buckets`, `ticket_tiers_create_buckets`), splitting the tier capacity evenly with the remainder to the first buckets (seed: VIP 50 → 13/13/12/12, Front Row 100 → 25×4, GA 500 → 125×4).
