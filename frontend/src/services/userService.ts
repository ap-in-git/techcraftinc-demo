import { ApiError } from './api/errors';
import { BASE_URL, fetchJson } from './api/http';

export interface CurrentUser {
  id: string;
  displayName: string;
  initials: string;
  countryCode: string;
  timezone: string;
}

/** Shape returned by `GET /api/users`. */
interface BackendUserView {
  id: string;
  displayName: string;
  timezone: string;
  countryCode?: string;
}

function initialsFor(displayName: string): string {
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  const initials = parts.slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('');
  return initials || '?';
}

let cachedUser: CurrentUser | null = null;
let pendingUser: Promise<CurrentUser> | null = null;

/**
 * Resolves the signed-in booking user from `GET /api/users`.
 *
 * The backend owns the user records (there is no sign-in in this demo), so the
 * frontend never hardcodes an identity: it always asks the service who is
 * booking. The result is cached for the session; pass `force` to re-fetch.
 */
export async function getCurrentUser(force = false): Promise<CurrentUser> {
  if (force) {
    cachedUser = null;
    pendingUser = null;
  }
  if (cachedUser) return cachedUser;
  if (pendingUser) return pendingUser;

  pendingUser = fetchJson<BackendUserView[]>(`${BASE_URL}/users`)
    .then((users) => {
      const first = Array.isArray(users) ? users.find((user) => user?.id) : undefined;
      if (!first) {
        throw new ApiError(
          'USER_NOT_FOUND',
          'No booking user is available. Seed the backend before booking tickets.',
          404,
        );
      }
      cachedUser = {
        id: first.id,
        displayName: first.displayName,
        initials: initialsFor(first.displayName),
        countryCode: first.countryCode ?? '',
        timezone: first.timezone,
      };
      return cachedUser;
    })
    .catch((error) => {
      pendingUser = null;
      throw error;
    })
    .then((user) => {
      pendingUser = null;
      return user;
    });

  return pendingUser;
}

/** Drops the cached identity so the next call re-reads it from the backend. */
export function resetCurrentUserCache(): void {
  cachedUser = null;
  pendingUser = null;
}
