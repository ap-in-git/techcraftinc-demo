import { describe, expect, it } from 'vitest';
import { httpApi } from '../services/api/httpApi';
import { getCurrentUser, resetCurrentUserCache } from '../services/userService';

const BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? 'http://localhost:8080/api';

/** These tests exercise the real HTTP adapter against a running backend. */
async function backendReachable(): Promise<boolean> {
  try {
    const response = await fetch(`${BASE_URL}/events`);
    return response.ok;
  } catch {
    return false;
  }
}

const backendUp = await backendReachable();

describe.skipIf(!backendUp)('httpApi against the backend', () => {
  it('lists concerts from GET /api/events', async () => {
    const concerts = await httpApi.listConcerts();
    expect(concerts.length).toBeGreaterThan(0);
    for (const concert of concerts) {
      expect(concert.slug).toBeTruthy();
      expect(concert.title).toBeTruthy();
      expect(concert.startsAt).toBeTruthy();
      expect(concert.venue.name).toBeTruthy();
    }
  });

  it('fetches one concert by slug and by id', async () => {
    const concerts = await httpApi.listConcerts();
    const first = concerts[0];

    const bySlug = await httpApi.getConcert(first.slug);
    expect(bySlug.id).toBe(first.id);
    expect(bySlug.title).toBe(first.title);

    const byId = await httpApi.getConcert(first.id);
    expect(byId.slug).toBe(first.slug);
  });

  it('returns a ticket catalog with priced, limited tiers', async () => {
    const concerts = await httpApi.listConcerts();
    const catalog = await httpApi.getTicketCatalog(concerts[0].slug);

    expect(catalog.tiers.length).toBeGreaterThan(0);
    for (const tier of catalog.tiers) {
      expect(tier.priceCents).toBeGreaterThan(0);
      expect(tier.maxPerOrder).toBeGreaterThan(0);
      expect(tier.availableQuantity).toBeGreaterThanOrEqual(0);
      expect(['available', 'limited', 'sold_out']).toContain(tier.status);
    }
    expect(catalog.currency).toBeTruthy();
  });

  it('resolves the booking user from GET /api/users', async () => {
    resetCurrentUserCache();
    const user = await getCurrentUser(true);
    expect(user.id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(user.displayName.length).toBeGreaterThan(0);
    expect(user.initials.length).toBeGreaterThan(0);
    // Cached: a second call must not change the identity.
    expect((await getCurrentUser()).id).toBe(user.id);
    resetCurrentUserCache();
  });
});

describe.skipIf(backendUp)('httpApi without a backend', () => {
  it('fails with a network error the services can normalize', async () => {
    await expect(httpApi.listConcerts()).rejects.toThrow();
  });
});
