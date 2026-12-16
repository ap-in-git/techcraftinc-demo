import type {
  Booking,
  ConfirmBookingRequest,
  CreateHoldOptions,
  CreateHoldRequest,
} from '../types/booking';
import { api } from './api';
import { toApiError } from './api/errors';

/**
 * Booking service — reserve (hold), release, pay (confirm) and fetch.
 * The frontend never computes a final charge; totals shown on confirmation are
 * whatever the service returns.
 */
export const bookingService = {
  async createHold(request: CreateHoldRequest, options: CreateHoldOptions): Promise<Booking> {
    try {
      return await api.createHold(request, options);
    } catch (error) {
      throw toApiError(error);
    }
  },

  async releaseHold(bookingId: string, userId: string): Promise<Booking> {
    try {
      return await api.releaseHold(bookingId, userId);
    } catch (error) {
      throw toApiError(error);
    }
  },

  async confirmBooking(bookingId: string, request: ConfirmBookingRequest): Promise<Booking> {
    try {
      return await api.confirmBooking(bookingId, request);
    } catch (error) {
      throw toApiError(error);
    }
  },

  async getBooking(bookingId: string): Promise<Booking> {
    try {
      return await api.getBooking(bookingId);
    } catch (error) {
      throw toApiError(error);
    }
  },
};
