import { httpApi } from './httpApi';

/**
 * The single API object used by every service. It talks straight to the Go
 * backend (`VITE_API_BASE_URL`, default `http://localhost:8080/api`).
 */
export const api = httpApi;

export type ApiSurface = typeof api;
