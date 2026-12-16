import type {
  Booking,
  BookingItem,
  BookingItemStatus,
  BookingStatus,
  ConfirmBookingRequest,
  CreateHoldOptions,
  CreateHoldRequest,
  PaymentStatus,
} from '../../types/booking';
import type {
  AvailabilityUpdate,
  Concert,
  ConcertCategory,
  TicketCatalogResponse,
  TicketTier,
  TicketTierId,
} from '../../types/concert';
import { BASE_URL, fetchJson } from './http';

// ---- Backend tier ids (fixed seed ids; see ../backend/internal/seed) ----

const TIER_ID_TO_UUID: Record<string, string> = {
  'vip':       '30000000-0000-4000-8000-000000000001',
  'front-row': '30000000-0000-4000-8000-000000000002',
  'ga':        '30000000-0000-4000-8000-000000000003',
};

const TIER_UUID_TO_ID: Record<string, TicketTierId> = {
  '30000000-0000-4000-8000-000000000001': 'vip',
  '30000000-0000-4000-8000-000000000002': 'front-row',
  '30000000-0000-4000-8000-000000000003': 'ga',
};

// Display metadata not stored on the backend tiers.
const TIER_META: Record<string, { description: string; perks: string[]; sortOrder: number }> = {
  VIP: {
    description: 'Premium concert experience with exclusive access and the best viewing area.',
    perks: ['Exclusive VIP entrance', 'Best seats, closest to the stage', 'Dedicated host & priority bar'],
    sortOrder: 1,
  },
  FRONT_ROW: {
    description: 'Get closer to the stage with premium front-row access.',
    perks: ['Premium bronze seating ring', 'Fast-track entry lane', 'Clear, elevated sightlines'],
    sortOrder: 2,
  },
  GA: {
    description: 'Affordable general admission access to the concert arena.',
    perks: ['Arena floor & upper terrace access', 'Food & wine villages', 'Standing and open seating'],
    sortOrder: 3,
  },
};

// ---- Event cache (uuid ↔ slug, populated lazily) ----

const uuidToSlug = new Map<string, string>();
const slugToUuid = new Map<string, string>();

let eventCachePromise: Promise<void> | null = null;

function ensureEventCache(): Promise<void> {
  if (eventCachePromise) return eventCachePromise;
  eventCachePromise = fetchJson<BackendEventView[]>(`${BASE_URL}/events`)
    .then((events) => {
      for (const ev of events) {
        uuidToSlug.set(ev.id, ev.slug);
        slugToUuid.set(ev.slug, ev.id);
      }
    })
    .catch(() => {
      eventCachePromise = null; // allow retry
    });
  return eventCachePromise;
}

function cacheEvent(ev: BackendEventView): void {
  uuidToSlug.set(ev.id, ev.slug);
  slugToUuid.set(ev.slug, ev.id);
}

function isUUID(s: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
}

// ---- Backend response shapes ----

interface BackendTierView {
  id: string;
  code: string;
  name: string;
  priceCents: number;
  capacity: number;
  remaining: number;
  maxPerOrder: number;
  soldOut: boolean;
}

interface BackendEventView {
  id: string;
  slug: string;
  name: string;
  artist: string;
  artistImage: string;
  image: string;
  imageAlt: string;
  category: string;
  tagline: string;
  shortDescription: string;
  description: string[];
  venue: string;
  venueCity: string;
  venueCountry: string;
  venueCountryCode: string;
  venueAddress: string;
  venueCapacity?: number;
  doorsOpen?: string;
  startsAt: string;
  timezone: string;
  runtimeMinutes?: number;
  ageRecommendation: string;
  highlights: string[];
  featured: boolean;
  featuredLine1?: string;
  featuredLine2?: string;
  currency: string;
  capacity: number;
  remaining: number;
  soldOut: boolean;
  tiers: BackendTierView[];
}

interface BackendPaymentResponse {
  status: string;
  provider: string;
  providerRef?: string;
  failureReason?: string;
}

interface BackendBookingItemResponse {
  tierId: string;
  tierCode: string;
  tierName: string;
  qty: number;
  unitPriceCents: number;
  lineTotalCents: number;
  status: string;
}

interface BackendBookingResponse {
  id: string;
  userId: string;
  eventId: string;
  status: string;
  totalCents: number;
  currency: string;
  expiresAt: string;
  paidAt?: string;
  createdAt: string;
  items: BackendBookingItemResponse[];
  payment?: BackendPaymentResponse;
}

// ---- Adapters ----

function adaptTier(t: BackendTierView): TicketTier {
  const id = TIER_UUID_TO_ID[t.id] ?? (t.id as TicketTierId);
  const meta = TIER_META[t.code] ?? { description: '', perks: [], sortOrder: 99 };
  const limited = !t.soldOut && t.remaining > 0 && t.remaining <= Math.ceil(t.capacity * 0.1);
  return {
    id,
    code: t.code as 'VIP' | 'FRONT_ROW' | 'GA',
    name: t.name,
    priceCents: t.priceCents,
    price: t.priceCents / 100,
    currency: 'USD',
    description: meta.description,
    perks: meta.perks,
    availableQuantity: t.remaining,
    status: t.soldOut ? 'sold_out' : limited ? 'limited' : 'available',
    maxPerOrder: t.maxPerOrder,
    sortOrder: meta.sortOrder,
  };
}

function adaptEventToConcert(ev: BackendEventView): Concert {
  cacheEvent(ev);
  const featuredLines =
    ev.featuredLine1 && ev.featuredLine2
      ? ([ev.featuredLine1, ev.featuredLine2] as [string, string])
      : undefined;
  return {
    id: ev.id,
    slug: ev.slug,
    title: ev.name,
    artist: ev.artist,
    artistImage: ev.artistImage,
    image: ev.image,
    imageAlt: ev.imageAlt,
    startsAt: ev.startsAt,
    doorsOpen: ev.doorsOpen ?? ev.startsAt,
    venue: {
      name: ev.venue,
      city: ev.venueCity,
      country: ev.venueCountry,
      countryCode: ev.venueCountryCode,
      address: ev.venueAddress,
      capacity: ev.venueCapacity ?? 0,
      timezone: ev.timezone,
    },
    category: ev.category as ConcertCategory,
    tagline: ev.tagline,
    description: ev.description ?? [],
    shortDescription: ev.shortDescription,
    currency: ev.currency,
    featured: ev.featured,
    featuredTitleLines: featuredLines,
    runtimeMinutes: ev.runtimeMinutes ?? 0,
    ageRecommendation: ev.ageRecommendation,
    highlights: ev.highlights ?? [],
  };
}

function adaptEventToCatalog(ev: BackendEventView): TicketCatalogResponse {
  return {
    concertId: ev.id,
    currency: ev.currency,
    tiers: ev.tiers.map(adaptTier).sort((a, b) => a.sortOrder - b.sortOrder),
    updatedAt: new Date().toISOString(),
  };
}

function adaptBooking(b: BackendBookingResponse): Booking {
  // Use slug as concertId so getConcert(slug) works in checkout/confirmation.
  const concertId = uuidToSlug.get(b.eventId) ?? b.eventId;

  const items: BookingItem[] = b.items.map((item) => ({
    tierId: TIER_UUID_TO_ID[item.tierId] ?? (item.tierId as TicketTierId),
    tierName: item.tierName,
    tierCode: item.tierCode as 'VIP' | 'FRONT_ROW' | 'GA',
    qty: item.qty,
    unitPriceCents: item.unitPriceCents,
    lineTotalCents: item.lineTotalCents,
    status: item.status as BookingItemStatus,
  }));

  const subtotalCents = items.reduce((s, i) => s + i.lineTotalCents, 0);

  return {
    id: b.id,
    reference: b.id.replace(/-/g, '').slice(0, 8).toUpperCase(),
    userId: b.userId,
    concertId,
    status: b.status as BookingStatus,
    currency: b.currency,
    items,
    pricing: {
      subtotalCents,
      bookingFeeCents: 0,
      taxCents: 0,
      totalCents: b.totalCents,
      currency: b.currency,
      taxIncluded: true,
    },
    expiresAt: b.expiresAt,
    createdAt: b.createdAt,
    paidAt: b.paidAt,
    payment: b.payment
      ? {
          status: b.payment.status as PaymentStatus,
          method: null,
          provider: b.payment.provider,
          providerRef: b.payment.providerRef,
          failureReason: b.payment.failureReason,
        }
      : undefined,
  };
}

// ---- API surface ----

export async function listConcerts(): Promise<Concert[]> {
  const events = await fetchJson<BackendEventView[]>(`${BASE_URL}/events`);
  return events.map(adaptEventToConcert).sort(
    (a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime(),
  );
}

export async function getConcert(concertId: string): Promise<Concert> {
  // concertId can be a UUID or a slug — backend accepts both.
  const ev = await fetchJson<BackendEventView>(`${BASE_URL}/events/${encodeURIComponent(concertId)}`);
  return adaptEventToConcert(ev);
}

export async function getTicketCatalog(concertId: string): Promise<TicketCatalogResponse> {
  // concertId can be a UUID (ArenaPage uses concert.id) or slug (TicketsPage).
  const ev = await fetchJson<BackendEventView>(`${BASE_URL}/events/${encodeURIComponent(concertId)}`);
  cacheEvent(ev);
  return adaptEventToCatalog(ev);
}

export async function createHold(
  request: CreateHoldRequest,
  options: CreateHoldOptions,
): Promise<Booking> {
  // Resolve slug → UUID if needed; cache ensures the lookup works.
  let eventId = request.concertId;
  if (!isUUID(request.concertId)) {
    await ensureEventCache();
    eventId = slugToUuid.get(request.concertId) ?? request.concertId;
  }

  const booking = await fetchJson<BackendBookingResponse>(`${BASE_URL}/bookings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-User-Id': options.userId,
      'Idempotency-Key': options.idempotencyKey,
    },
    body: JSON.stringify({
      eventId,
      items: request.items.map((item) => ({
        tierId: TIER_ID_TO_UUID[item.tierId] ?? item.tierId,
        qty: item.qty,
      })),
    }),
  });
  await ensureEventCache();
  return adaptBooking(booking);
}

export async function getBooking(bookingId: string): Promise<Booking> {
  await ensureEventCache();
  const booking = await fetchJson<BackendBookingResponse>(`${BASE_URL}/bookings/${bookingId}`);
  return adaptBooking(booking);
}

export async function releaseHold(bookingId: string, _userId: string): Promise<Booking> {
  // The backend has no release endpoint; return current state and let the hold
  // expire naturally after 10 minutes.
  return getBooking(bookingId);
}

export async function confirmBooking(
  bookingId: string,
  request: ConfirmBookingRequest,
): Promise<Booking> {
  await ensureEventCache();
  // The backend only stores the optional paymentToken; customer details and
  // the chosen payment method stay client-side in this demo.
  const booking = await fetchJson<BackendBookingResponse>(
    `${BASE_URL}/bookings/${bookingId}/payment`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': request.userId,
      },
      body: JSON.stringify({ paymentToken: request.paymentToken ?? '' }),
    },
  );
  return adaptBooking(booking);
}

export function subscribeAvailability(
  _concertId: string,
  _listener: (reason: AvailabilityUpdate['reason']) => void,
): () => void {
  // The backend has no push channel yet — `useTicketCatalog` polls and
  // refreshes on focus/visibility instead. Back this with SSE/WebSocket later.
  return () => undefined;
}

export const httpApi = {
  listConcerts,
  getConcert,
  getTicketCatalog,
  createHold,
  getBooking,
  releaseHold,
  confirmBooking,
  subscribeAvailability,
};
