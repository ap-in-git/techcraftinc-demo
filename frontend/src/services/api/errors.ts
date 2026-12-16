import type { ApiErrorCode } from '../../types/api';

export class ApiError extends Error {
  readonly code: ApiErrorCode | string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: ApiErrorCode | string,
    message: string,
    status = 400,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function toApiError(error: unknown): ApiError {
  if (isApiError(error)) return error;
  if (error instanceof DOMException && error.name === 'AbortError') {
    return new ApiError('TIMEOUT', 'The request took too long. Please try again.', 408);
  }
  if (error instanceof TypeError) {
    return new ApiError(
      'NETWORK_ERROR',
      'We could not reach the booking service. Check your connection and try again.',
      0,
    );
  }
  return new ApiError('UNKNOWN', 'Something went wrong. Please try again.', 500);
}

export function getErrorCode(error: unknown): string {
  return isApiError(error) ? error.code : 'UNKNOWN';
}
