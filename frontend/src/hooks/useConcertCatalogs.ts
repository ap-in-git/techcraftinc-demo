import { useEffect, useMemo, useState } from 'react';
import { ticketService } from '../services/ticketService';
import type { TicketCatalogResponse } from '../types/concert';

/**
 * Fetches the live catalog for several concerts in parallel and keeps each
 * entry fresh through the availability subscription. Used on discovery views
 * so starting prices and availability always come from the ticket service.
 */
export function useConcertCatalogs(concertIds: string[]): {
  catalogs: Record<string, TicketCatalogResponse>;
  loading: boolean;
} {
  const idsKey = concertIds.join('|');
  const [catalogs, setCatalogs] = useState<Record<string, TicketCatalogResponse>>({});
  const [loading, setLoading] = useState(concertIds.length > 0);

  useEffect(() => {
    const ids = idsKey ? idsKey.split('|') : [];
    if (ids.length === 0) {
      setCatalogs({});
      setLoading(false);
      return undefined;
    }

    let cancelled = false;
    setLoading(true);

    const loadOne = async (concertId: string) => {
      try {
        const catalog = await ticketService.getTicketCatalog(concertId);
        if (cancelled) return;
        setCatalogs((previous) => ({ ...previous, [concertId]: catalog }));
      } catch {
        // A failed catalog on a discovery card degrades gracefully; the card
        // simply omits live availability until the next refresh.
      }
    };

    void Promise.all(ids.map(loadOne)).finally(() => {
      if (!cancelled) setLoading(false);
    });

    const unsubscribers = ids.map((concertId) =>
      ticketService.subscribeAvailability(concertId, () => {
        void loadOne(concertId);
      }),
    );

    return () => {
      cancelled = true;
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [idsKey]);

  return useMemo(() => ({ catalogs, loading }), [catalogs, loading]);
}
