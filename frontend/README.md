# Colosseum Live — Concert Ticket Booking Frontend

A desktop-first, Colosseum-inspired concert ticket booking experience built with **React 19, TypeScript, Three.js, React Three Fiber, @react-three/drei, Tailwind CSS and Framer Motion**.

The frontend talks directly to the Go backend in `../backend` (`VITE_API_BASE_URL`, default `http://localhost:8080/api`). There is no in-browser mock: concerts, tiers, availability, holds, payments and the booking user all come from the API, and the presentation layer only talks to the service layer.

## Run it

```bash
# terminal 1 — backend (Postgres + API, see ../backend/README.md)
cd backend && make db-up && make seed && make run
make reaper        # second terminal: expires stale holds

# terminal 2 — frontend
cd frontend
npm install
npm run dev
```

Open <http://localhost:5173>.

```bash
npm run build      # type-check + production build to dist/
npm run preview    # serve the production build
npm test           # Vitest unit tests
npm run typecheck  # tsc project build
```

Requires Node.js 20.19+ (developed on Node 22).

## What you can do

| Route | Page |
|---|---|
| `/` | Immersive 3D hero, featured concert, upcoming performances with category filters, artists, venue |
| `/arena` | Full-screen interactive arena explorer with zone details and a direct path to booking |
| `/concerts/:slug` | Concert details, artwork, local-time schedule, venue information, three ticket tiers |
| `/concerts/:slug/tickets` | **3D colosseum + live ticket catalog + persistent booking summary** side by side |
| `/checkout?hold=…` | Checkout form with validation, simulated payment, live hold countdown, modify/cancel |
| `/confirmation/:bookingId` | Premium confirmation, digital ticket, QR placeholder, SVG ticket download |

### The booking journey (happy path)

1. From the homepage, choose **Explore Concerts** or open **The Arena** and pick a zone.
2. On the ticket page, pick quantities in the 2D catalog **or** hover/click the VIP, Front Row and GA rings in the 3D scene. Both interfaces share one React selection state.
   - VIP **$100** · Front Row **$50** · General Admission **$10**
   - Example: 2 VIP + 1 Front Row + 3 GA = **$280**
3. **Continue to Checkout** creates a 10-minute hold through the booking service (no charge yet) and takes you to `/checkout?hold=<id>`.
4. Fill contact details and pay. Demo cards:
   - **Approve:** `4242 4242 4242 4242`, any future expiry (`12/29`), any 3-digit CVC
   - **Decline:** `4000 0000 0000 0002` — releases the hold, shows an error, preserves the form and ticket selection; **Reserve again & pay** creates a fresh hold and retries.
   - Apple Pay / PayPal options exercise the wallet placeholder path (always succeeds).
5. On success you land on the confirmation page. **Download Ticket** saves a self-contained `.svg` e-ticket.

The footer has a **Clear saved selection** link that wipes the locally persisted seat selection.

### Other states worth trying

- **Sold out:** *Nocturne Live* Front Row and *Velvet Hours* VIP cannot be selected (backend seed).
- **Limited availability:** *Echoes of Empire* VIP, *Fire & Gold* VIP, *Velvet Hours* Front Row/GA.
- **Modify selection / Cancel reservation:** both release the hold and restore inventory. Modify keeps quantities; Cancel asks for confirmation, clears the selection and returns to the ticket page with a notice.
- **Expired hold:** let the countdown hit `00:00`. Checkout shows the expired state, restores inventory, and **Reserve again & pay** re-holds the same tickets before charging.
- **Live availability:** open the ticket page in two tabs. A hold or cancellation in one tab is picked up by the other tab's poll/focus refresh. If stock drops below a selected quantity, the selection is clamped with a notice and totals update.
- **No WebGL:** the 3D canvas falls back to a static arena plan; the catalog, checkout and all booking logic still work.
- **Reduced motion:** `prefers-reduced-motion` disables the camera intro, Framer transitions, pulsing highlights, particles and beams.

## Architecture

```
src/
  components/            UI components (cards, catalog, summary, checkout, confirmation, shared UI)
    layout/              Navbar, Footer
    ui/                  LoadingScreen, ErrorState, CountdownTimer, ConfirmDialog, StatusPill, Logo
  features/tickets/      Shared TicketSelectionContext + 3D zone info panel
  hooks/                 Catalog fetching, live availability, current user, countdown, reduced motion, WebGL, titles
  pages/                 Home, ConcertDetails, Arena, Tickets, Checkout, Confirmation, NotFound
  services/
    api/                 API boundary: http.ts (fetch + error envelope), httpApi.ts (backend adapter), errors.ts
    concertService.ts    listConcerts, getConcert
    ticketService.ts     getTicketCatalog, subscribeAvailability
    bookingService.ts    createHold, releaseHold, confirmBooking, getBooking
    userService.ts       current booking user from GET /api/users
  three/
    scenes/              ColosseumScene (lazy boundary + WebGL fallback) + canvas + static fallback
    models/              AmphitheaterModel, StageModel, TicketSection3D, Atmosphere, geometry helpers
    materials/           palette, procedural stone/sun/particle textures
    interactions/        CameraRig (OrbitControls + cinematic focus transitions)
  types/                 Concert, ticket, booking, checkout and API error types
  utils/                 Intl money/date helpers, countries/phone, validation, IDs, QR placeholder, SVG ticket
  test/                  Vitest suites
```

### Frontend / backend boundary

- Pages and components **never compute prices or availability**. Prices, statuses, quantities, limits, totals, expiry and payment state come from `concertService` / `ticketService` / `bookingService`.
- `src/services/api/index.ts` exports the single `api` object — the HTTP adapter in `httpApi.ts`:
  - `listConcerts`, `getConcert`, `getTicketCatalog` → `GET /api/events`, `GET /api/events/:id`
  - `createHold` (`X-User-Id` + `Idempotency-Key`), `getBooking`, `confirmBooking` → `POST /api/bookings`, `GET /api/bookings/:id`, `POST /api/bookings/:id/payment`
  - `releaseHold` re-reads the booking (the backend expires holds with its reaper; there is no release endpoint)
  - `subscribeAvailability` is a no-op until the backend exposes SSE/WebSocket; `useTicketCatalog` polls and refreshes on focus/visibility
- `src/services/userService.ts` resolves the booking identity from `GET /api/users` (cached per session); `useCurrentUser` exposes it to the UI, and the checkout page blocks with a retry state if it cannot be resolved.
- Backend UUIDs are translated at the adapter: event UUID ↔ slug, tier UUID ↔ `vip` / `front-row` / `ga`. Tier descriptions/perks are presentation metadata (`TIER_META`) because the backend tiers only store code/name/price/capacity.
- `createHold` and `confirmBooking` keep the booking-flow guarantees in the service layer:
  - all-or-nothing multi-tier inventory check/decrement;
  - idempotency keys stored with request fingerprints (same payload replays; different payload → `422`);
  - holds expire at a backend-provided timestamp; stale holds are reaped and inventory restored once;
  - declined payments release inventory once and leave the booking unpayable;
  - confirmation re-checks the hold deadline and is idempotent for already-paid bookings.
- Seat-selection UI state is kept in `sessionStorage` (`colosseum-live.selection.v1`); all booking state lives in the backend.

### Integration notes for the real backend

The Go backend's endpoints are event-centric (`/api/events`, `/api/users`, `/api/bookings`, `/api/bookings/:id/payment`) and are already wired:

1. `httpApi.ts` implements the `api` surface with `fetch`, `X-User-Id`, `Idempotency-Key` and the `{ error: { code, message } }` envelope (shared `fetchJson` in `http.ts`).
2. `EventView + tiers + availability` are mapped into `Concert`/`TicketCatalogResponse` (including `availableQuantity`, `status`, `maxPerOrder`).
3. Back `subscribeAvailability` with SSE/WebSocket when the backend gains a push channel; polling and refresh-on-focus already run in `useTicketCatalog`.
4. Swap `userService` for a real session/profile source of truth when accounts arrive.
5. Wire the payment integration point in `PaymentMethod` to the provider's hosted fields; `getPaymentToken` currently maps the demo card to `sim_ok` / `fail`.

No UI changes are required for any of the above.

## The 3D Colosseum

- **Procedural geometry only** — no downloaded 3D models or environment maps.
- **Elliptical amphitheatre** (shared 0.74 z/x aspect): stepped cavea with 14 rows, 56 bays × 3 storeys of instanced arch frames, instanced columns/capitals/bases, attic wall with pilasters and windows, cornice bands and outer plinth.
- **Three ticket zones** mapped directly to `vip`, `front-row`, `ga`:
  - VIP: inner golden ring, 6 rows of gold seating blocks around the stage.
  - Front Row: surrounding bronze ring.
  - GA: outer floor crowd plus the whole cavea bowl.
  - Each zone has tinted floors, luminous boundary rings, instanced seats/crowd, an additive highlight wash, emissive accents and a point light that respond to hover/selection.
- **Stage:** gilded elliptical podium, Roman arch framing a procedural glowing “sun” LED disc, performer silhouettes, microphone, floor monitors, lighting truss, moving-head fixtures, aimed spotlights and swaying volumetric light cone beams.
- **Camera:** `CameraRig` starts with a slow elevated reveal, then supports orbit + zoom (zoom is disabled in the hero so the page still scrolls). Selecting a zone flies the camera over the facade to an elevated view of that ring; **Reset View / Full Arena** returns to the overview. Dragging during a transition cancels the tween.
- **Interaction:** raycast hover + click on zones and cavea, pointer cursor, projected DOM zone labels updated each frame without nested React roots, reduced-motion aware highlight pulses and particles.
- **Performance:** instanced meshes for repeating elements, one shared arch geometry, lazy-loaded canvas chunk (`React.lazy`), DPR capped at 1.6, mobile not targeted.
- **Resilience:** WebGL capability detection, error boundary, static SVG arena fallback.

## Global audience support

- Dates/times are stored as UTC ISO strings and rendered with `Intl.DateTimeFormat` in the **viewer's timezone** by default. Concert details also show venue-local time as secondary information.
- Money is integer cents; `Intl.NumberFormat` renders it in the catalog's configured currency (USD default).
- Country selector covers all countries known to `libphonenumber-js`; phone numbers are validated against the selected country and normalized to E.164 with the dial code prefix. Country defaults to the browser locale's region.
- Service errors are normalized to `ApiError` (`NETWORK_ERROR`, `TIMEOUT`, `SOLD_OUT`, `HOLD_EXPIRED`, `PAYMENT_FAILED`, …) with retry-friendly messages.

## Testing

```bash
npm test
```

- `src/test/validation.test.ts` — money/countdown formatting, card formatting/Luhn/expiry, demo token mapping, checkout field validation, international phone validation, ticket availability helpers, QR placeholder determinism.

The complete journey was also exercised in Chromium (desktop 1440×900 and 1280×800): 3D hover/click on all three zones, catalog ↔ 3D panel ↔ summary sync, hold creation, validation errors, simulated decline + retry, hold expiry + re-hold, cancel/modify, cross-tab live updates, stock-drop clamping, sold-out tiers, reduced motion, static fallback and the 404 route.

## Decisions & trade-offs

- **Fees and taxes:** current pricing is all-inclusive — booking fee $0 and taxes included — so the documented examples (2 VIP + 1 Front Row + 3 GA = $280) hold exactly. The summary still renders fee/tax rows separately if the backend later returns non-zero amounts.
- **Server-authoritative booking:** the UI never reserves inventory on its own. Hold and payment state live in the Go backend; the frontend only renders what the API returns and re-syncs after every conflict.
- **No router-level data library:** the app uses small typed hooks around services, which keeps the API boundary explicit and the bundle small.
- **Typography/assets:** Cinzel, Cormorant Garamond and Manrope are bundled locally via `@fontsource`; concert/venue photography lives in `public/images` (Unsplash photography, used as placeholders). No runtime requests to third-party font or image CDNs are needed.
- **QR code:** intentionally a deterministic placeholder, clearly labelled as non-scannable. Replace with a signed payload from the ticket backend.
- **Desktop-first:** layouts target ≥1280–1440 px; below 1100 px the ticket workspace stacks rather than optimizing a separate mobile experience.

## Image credits

Concert, artist and venue photography from [Unsplash](https://unsplash.com) (placeholder use): photo IDs `1470229722913-7c0e2dbbafd3`, `1459749411175-04bf5292ceea`, `1506157786151-b8491531f063`, `1524368535928-5b5e00ddc76b`, `1501612780327-45045538702b`, `1549213783-8284d0336c4f`, `1493225457124-a3eb161ffa5f`, `1516450360452-9312f5e86fc7`, `1514525253161-7a46d19cd819`, `1525201548942-d8732f6617a0`, `1540039155733-5bb30b53aa14`, `1516280440614-37939bbacd81`, `1552832230-c0197dd311b5`, `1515542622106-78bda8ba0e5b`.
