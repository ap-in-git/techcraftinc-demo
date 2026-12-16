export type ConcertCategory = 'Pop' | 'Rock' | 'Electronic' | 'Folk' | 'Soul' | 'Classical';

export interface Venue {
  name: string;
  city: string;
  country: string;
  countryCode: string;
  address: string;
  capacity: number;
  timezone: string;
}

export type TicketTierId = 'vip' | 'front-row' | 'ga';

export type TierAvailabilityStatus = 'available' | 'limited' | 'sold_out';

export interface Concert {
  id: string;
  slug: string;
  title: string;
  artist: string;
  artistImage: string;
  image: string;
  imageAlt: string;
  startsAt: string;
  doorsOpen: string;
  venue: Venue;
  category: ConcertCategory;
  tagline: string;
  description: string[];
  shortDescription: string;
  currency: string;
  featured: boolean;
  /** Optional editorial line breaks for the featured concert lockup. */
  featuredTitleLines?: [string, string];
  runtimeMinutes: number;
  ageRecommendation: string;
  highlights: string[];
}

export interface TicketTier {
  id: TicketTierId;
  code: 'VIP' | 'FRONT_ROW' | 'GA';
  name: string;
  priceCents: number;
  price: number;
  currency: string;
  description: string;
  perks: string[];
  /** Null means the backend did not expose a count — never invent one in the UI. */
  availableQuantity: number | null;
  status: TierAvailabilityStatus;
  maxPerOrder: number;
  sortOrder: number;
}

export interface TicketCatalogResponse {
  concertId: string;
  currency: string;
  tiers: TicketTier[];
  updatedAt: string;
}

export interface AvailabilityUpdate {
  concertId: string;
  catalog: TicketCatalogResponse;
  reason: 'hold' | 'confirmed' | 'released' | 'expired' | 'sync';
}
