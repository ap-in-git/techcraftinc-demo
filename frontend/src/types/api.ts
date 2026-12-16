export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
}

export type ApiErrorCode =
  | 'INVALID_REQUEST'
  | 'EVENT_NOT_FOUND'
  | 'TIER_NOT_FOUND'
  | 'INVALID_TIER'
  | 'FORBIDDEN'
  | 'QUANTITY_LIMIT_EXCEEDED'
  | 'SOLD_OUT'
  | 'QUANTITY_UNAVAILABLE'
  | 'IDEMPOTENCY_KEY_REUSED'
  | 'BOOKING_NOT_FOUND'
  | 'HOLD_EXPIRED'
  | 'PAYMENT_FAILED'
  | 'PAYMENT_IN_PROGRESS'
  | 'BOOKING_NOT_PAYABLE'
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'UNKNOWN';
