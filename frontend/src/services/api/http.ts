import type { ApiErrorEnvelope } from '../../types/api';
import { ApiError } from './errors';

/** Backend base URL. Override with `VITE_API_BASE_URL` (see `.env.example`). */
export const BASE_URL =
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? 'http://localhost:8080/api';

/**
 * Fetches a JSON resource from the backend. Non-2xx responses follow the
 * backend's `{"error":{"code","message"}}` envelope and are thrown as
 * {@link ApiError}; transport failures (backend down, offline) propagate as
 * `TypeError` and are mapped by `toApiError` at the service boundary.
 */
export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, init);
  const text = await resp.text();
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    throw new ApiError('UNKNOWN', `Unexpected server response (status ${resp.status}).`, resp.status);
  }
  if (!resp.ok) {
    const envelope = json as ApiErrorEnvelope | null;
    const code = envelope?.error?.code ?? 'UNKNOWN';
    const message = envelope?.error?.message ?? `Request failed with status ${resp.status}.`;
    throw new ApiError(code, message, resp.status);
  }
  return json as T;
}
