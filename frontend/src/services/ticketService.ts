import type { AvailabilityUpdate, TicketCatalogResponse } from '../types/concert';
import { api } from './api';
import { toApiError } from './api/errors';

export const ticketService = {
  async getTicketCatalog(concertId: string): Promise<TicketCatalogResponse> {
    try {
      return await api.getTicketCatalog(concertId);
    } catch (error) {
      throw toApiError(error);
    }
  },

  /**
   * Live availability feed. The backend has no push channel yet, so this
   * currently degrades to a no-op and `useTicketCatalog` polls instead; an SSE
   * or WebSocket implementation can be dropped in here without changing any
   * calling code.
   */
  subscribeAvailability(
    concertId: string,
    onUpdate: (update: Pick<AvailabilityUpdate, 'reason'>) => void,
  ): () => void {
    try {
      return api.subscribeAvailability(concertId, (reason) => {
        onUpdate({ reason });
      });
    } catch {
      return () => undefined;
    }
  },
};
