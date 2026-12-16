import type { TicketTier, TicketTierId, TierAvailabilityStatus } from '../types/concert';

export const TIER_IDS: TicketTierId[] = ['vip', 'front-row', 'ga'];

export interface TierMeta {
  label: string;
  shortLabel: string;
  roman: string;
  accent: string;
  accentMuted: string;
  zonePosition: string;
  fallbackDescription: string;
}

/**
 * Presentation metadata only. Prices, availability, limits and descriptions
 * always come from the ticket catalog API response.
 */
export const TIER_META: Record<TicketTierId, TierMeta> = {
  vip: {
    label: 'VIP',
    shortLabel: 'VIP',
    roman: 'I',
    accent: '#D6AD65',
    accentMuted: 'rgba(214, 173, 101, 0.14)',
    zonePosition: 'Inner circle · Closest to the stage',
    fallbackDescription: 'Premium concert experience with exclusive access and the best viewing area.',
  },
  'front-row': {
    label: 'Front Row',
    shortLabel: 'Front Row',
    roman: 'II',
    accent: '#B77B48',
    accentMuted: 'rgba(183, 123, 72, 0.15)',
    zonePosition: 'Middle ring · Surrounding VIP',
    fallbackDescription: 'Get closer to the stage with premium front-row access.',
  },
  ga: {
    label: 'General Admission',
    shortLabel: 'GA',
    roman: 'III',
    accent: '#89918B',
    accentMuted: 'rgba(137, 145, 139, 0.15)',
    zonePosition: 'Outer floor & terraces · Full arena access',
    fallbackDescription: 'Affordable general admission access to the concert arena.',
  },
};

export function isTicketTierId(value: unknown): value is TicketTierId {
  return value === 'vip' || value === 'front-row' || value === 'ga';
}

export function getTierDisplayName(tierId: TicketTierId): string {
  return TIER_META[tierId].label;
}

export function getMaxSelectable(tier: Pick<TicketTier, 'availableQuantity' | 'maxPerOrder' | 'status'>): number {
  if (tier.status === 'sold_out') return 0;
  const limit = Math.max(0, tier.maxPerOrder);
  if (tier.availableQuantity === null) return limit;
  return Math.min(limit, Math.max(0, tier.availableQuantity));
}

export function getStatusLabel(status: TierAvailabilityStatus): string {
  switch (status) {
    case 'available':
      return 'Available';
    case 'limited':
      return 'Limited availability';
    case 'sold_out':
      return 'Sold out';
  }
}

export function getStatusTone(status: TierAvailabilityStatus): 'positive' | 'warning' | 'neutral' {
  switch (status) {
    case 'available':
      return 'positive';
    case 'limited':
      return 'warning';
    case 'sold_out':
      return 'neutral';
  }
}

export function getAvailabilityDetail(tier: TicketTier): string {
  if (tier.status === 'sold_out') return 'No tickets remaining';
  if (tier.availableQuantity === null) return 'Available · quantity confirmed at checkout';
  if (tier.availableQuantity === 1) return 'Only 1 ticket left';
  if (tier.status === 'limited') return `Only ${tier.availableQuantity.toLocaleString()} tickets left`;
  return `${tier.availableQuantity.toLocaleString()} tickets available`;
}

export function getConcertAvailability(tiers: TicketTier[]): {
  label: string;
  tone: 'positive' | 'warning' | 'neutral';
} {
  if (tiers.length === 0 || tiers.every((tier) => tier.status === 'sold_out')) {
    return { label: 'Sold out', tone: 'neutral' };
  }
  const selectable = tiers.filter((tier) => tier.status !== 'sold_out');
  if (selectable.some((tier) => tier.status === 'limited') || selectable.length < tiers.length) {
    return { label: 'Limited availability', tone: 'warning' };
  }
  return { label: 'On sale now', tone: 'positive' };
}

export function emptyQuantities(): Record<TicketTierId, number> {
  return { vip: 0, 'front-row': 0, ga: 0 };
}
