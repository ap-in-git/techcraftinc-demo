import type { TicketTierId } from './concert';

export type BookingStatus = 'PENDING_PAYMENT' | 'PAID' | 'PAYMENT_FAILED' | 'EXPIRED' | 'CANCELLED';

export type BookingItemStatus = 'HELD' | 'CONFIRMED' | 'RELEASED' | 'EXPIRED';

export type PaymentMethodId = 'card' | 'apple-pay' | 'paypal';

export type PaymentStatus = 'PENDING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED' | 'VOIDED' | 'REFUNDED';

export interface BookingItem {
  tierId: TicketTierId;
  tierName: string;
  tierCode: 'VIP' | 'FRONT_ROW' | 'GA';
  qty: number;
  unitPriceCents: number;
  lineTotalCents: number;
  status: BookingItemStatus;
}

export interface PriceBreakdown {
  subtotalCents: number;
  bookingFeeCents: number;
  taxCents: number;
  totalCents: number;
  currency: string;
  taxIncluded: boolean;
}

export interface CustomerDetails {
  fullName: string;
  email: string;
  /** ISO 3166-1 alpha-2 country code of residence. */
  countryCode: string;
  countryName: string;
  /** ISO country code used for the phone number's dialling code. */
  phoneCountry: string;
  phoneCountryCode: string;
  phoneNumber: string;
  phoneE164: string;
}

export interface PaymentInfo {
  status: PaymentStatus;
  method: PaymentMethodId | null;
  provider: string;
  providerRef?: string;
  failureReason?: string;
}

export interface Booking {
  id: string;
  reference: string;
  userId: string;
  concertId: string;
  status: BookingStatus;
  currency: string;
  items: BookingItem[];
  pricing: PriceBreakdown;
  expiresAt: string;
  createdAt: string;
  paidAt?: string;
  cancelledAt?: string;
  payment?: PaymentInfo;
  customer?: CustomerDetails;
}

export interface BookingItemInput {
  tierId: TicketTierId;
  qty: number;
}

export interface CreateHoldRequest {
  concertId: string;
  items: BookingItemInput[];
}

export interface CreateHoldOptions {
  userId: string;
  idempotencyKey: string;
}

export interface ConfirmBookingRequest {
  userId: string;
  paymentMethod: PaymentMethodId;
  /** Payment token. `fail`, `declined` or `failure` simulate a declined charge. */
  paymentToken?: string;
  customer: CustomerDetails;
}

export interface BookingConfirmationResult {
  booking: Booking;
}
