import type { Concert } from '../types/concert';
import { api } from './api';
import { toApiError } from './api/errors';

export const concertService = {
  async listConcerts(): Promise<Concert[]> {
    try {
      return await api.listConcerts();
    } catch (error) {
      throw toApiError(error);
    }
  },

  async getConcert(concertId: string): Promise<Concert> {
    try {
      return await api.getConcert(concertId);
    } catch (error) {
      throw toApiError(error);
    }
  },
};
