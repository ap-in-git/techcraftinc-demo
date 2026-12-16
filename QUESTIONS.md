# Take Home Assignment — Clarifying Questions

**Assignment:** Ticket Booking System (React + TS frontend, Node/Go backend, 5-day due date)
**Contact:** amars@techkraftinc.com

Questions are ordered by how much the answer changes the implementation. Each includes a
fallback assumption so work isn't blocked if no reply arrives.

---

## Critical (changes core design / schema)

1. **Inventory model: assigned seats or tier capacity pools?**
   "Must not book the same ticket" sounds seat-level, but "1+ quantity per tier" sounds
   count-level. Does a VIP ticket mean a specific seat (e.g. seat #14) or one of N VIP spots?
   *Fallback: tier capacity pools with atomic decrement, not individual numbered seats.*

2. **Holds vs. direct purchase?**
   While checkout/payment is in flight, should the unit be temporarily reserved (e.g. 5–10 min
   TTL, auto-released on expiry/abandonment), or is availability only decremented on confirmed
   booking?
   *Fallback: short-lived reservation with TTL + atomic confirm, released on payment
   failure/timeout.*

3. **Is payment synchronous or async?**
   Should we simulate a webhook/PSP callback (booking stays `pending` until confirmed), or can
   payment be an in-request step that succeeds/fails immediately? Should we demo failure paths?
   *Fallback: simulated sync charge with explicit success/failure injection for demos;
   pending -> confirmed state machine.*

4. **Single order across multiple tiers, or one tier per transaction?**
   Can one order contain, e.g., 2 VIP + 3 GA?
   *Fallback: one order with multiple line items, committed in a single atomic transaction.*

5. **Idempotency expectations?**
   Should the booking API accept a client idempotency key so retries/double-clicks don't
   double-charge?
   *Fallback: yes — `Idempotency-Key` header, stored with result replay.*

6. **Per-order / per-user limits?**
   Max quantity per tier or per order (anti-scalping)? Any "sold out" behavior to demo?
   *Fallback: e.g. max 6 per tier per order, no user-level cap.*

---

## Scope & deliverables

7. **Is a live deployed URL required, or repo + local run steps?**
   Free-tier hosting only, or purely local Docker Compose?
   *Fallback: local `docker compose up` + README run steps, optionally a free deploy.*

8. **Single concert/event, or list of events + dates/venues?**
   Should the catalog support multiple events, or one hardcoded concert?
   *Fallback: one seeded event, schema event-scoped.*

9. **How are "two users" distinguished without auth?**
   Mock user selector / session token? Do you want a "my bookings" view?
   *Fallback: simple mock user picker on the client; user id sent in a header.*

10. **Seed data volume?**
    Any preferred ticket counts per tier to make contention visible?
    *Fallback: e.g. 50 VIP / 100 Front Row / 500 GA.*

11. **Scale / HA / performance section is README-only, or also code artifacts?**
    ("Just discuss" suggests docs, but do you want a runnable concurrency/load demo script —
    e.g. a parallel booking test proving exactly N successes?)
    *Fallback: README design discussion + a runnable parallel-booking script.*

---

## Nice to clarify

12. **Stack preferences inside the constraints?**
    Any preference among Express / Fastify / NestJS, Prisma / Drizzle / raw SQL, Redis — or
    full choice left to us?

13. **Testing bar:**
    "Bonus, not required" — is a concurrency/race test suite plus unit tests enough to count
    as the bonus?

14. **Submission mechanics:**
    Public GitHub repo link? Invite a specific account for private? Any demo video wanted? Is
    emailing amars@techkraftinc.com the submission channel?

15. **Deadline:**
    "5 days from receipt" — what exact date/time (and whose timezone) is expected?

16. **UX expectations:**
    Responsive/mobile required? Accessibility bar? Any branding or currency-display specifics
    beyond USD?

17. **Global-user section:**
    Beyond currency (USD) and timezone display, do you care about anything else (locale, data
    residency, regional latency)?
