import { useCallback, useEffect, useRef, useState } from 'react';
import { ticketService } from '../services/ticketService';
import { toApiError, type ApiError } from '../services/api/errors';
import type { TicketCatalogResponse } from '../types/concert';

interface CatalogState {
  catalog: TicketCatalogResponse | null;
  loading: boolean;
  error: ApiError | null;
  syncWarning: string | null;
  refreshing: boolean;
  lastSyncedAt: number | null;
  live: boolean;
}

interface RefreshOptions {
  silent?: boolean;
}

/**
 * Loads the ticket catalog and keeps it fresh:
 *  - refreshes whenever the ticket UI mounts / regains focus
 *  - subscribes to real-time availability updates
 *  - polls gently as a fallback if the live channel is unavailable
 */
export function useTicketCatalog(concertId: string | undefined, options: { live?: boolean } = {}) {
  const live = options.live ?? true;
  const [state, setState] = useState<CatalogState>({
    catalog: null,
    loading: Boolean(concertId),
    error: null,
    syncWarning: null,
    refreshing: false,
    lastSyncedAt: null,
    live: false,
  });
  const requestSeq = useRef(0);
  const mountedRef = useRef(true);
  const concertRef = useRef(concertId);
  concertRef.current = concertId;

  const refresh = useCallback(
    async (refreshOptions: RefreshOptions = {}): Promise<TicketCatalogResponse | null> => {
      const targetConcert = concertRef.current;
      if (!targetConcert) return null;
      const seq = requestSeq.current + 1;
      requestSeq.current = seq;

      if (!refreshOptions.silent) {
        setState((previous) => ({
          ...previous,
          loading: previous.catalog?.concertId === targetConcert ? previous.loading : true,
          refreshing: previous.catalog?.concertId === targetConcert,
          error: null,
        }));
      } else {
        setState((previous) => ({ ...previous, refreshing: true }));
      }

      try {
        const catalog = await ticketService.getTicketCatalog(targetConcert);
        if (!mountedRef.current || requestSeq.current !== seq) return catalog;
        setState((previous) => ({
          ...previous,
          catalog,
          loading: false,
          refreshing: false,
          error: null,
          syncWarning: null,
          lastSyncedAt: Date.now(),
        }));
        return catalog;
      } catch (error) {
        if (!mountedRef.current || requestSeq.current !== seq) return null;
        const apiError = toApiError(error);
        setState((previous) => {
          // Initial load failure gets a full error state; background refresh failures
          // keep the last known catalog visible with a warning.
          if (!previous.catalog || previous.catalog.concertId !== targetConcert) {
            return {
              ...previous,
              loading: false,
              refreshing: false,
              error: apiError,
            };
          }
          return {
            ...previous,
            loading: false,
            refreshing: false,
            syncWarning: 'Live availability could not be refreshed. Counts may be out of date.',
          };
        });
        return null;
      }
    },
    [],
  );

  // Reset and load when the concert changes.
  useEffect(() => {
    mountedRef.current = true;
    setState({
      catalog: null,
      loading: Boolean(concertId),
      error: null,
      syncWarning: null,
      refreshing: false,
      lastSyncedAt: null,
      live: false,
    });
    if (concertId) {
      void refresh();
    }
    return () => {
      mountedRef.current = false;
      requestSeq.current += 1;
    };
  }, [concertId, refresh]);

  // Real-time updates + focus/visibility refresh + polling fallback.
  useEffect(() => {
    if (!concertId || !live) return undefined;

    let disposed = false;
    const unsubscribe = ticketService.subscribeAvailability(concertId, () => {
      if (disposed) return;
      void refresh({ silent: true });
    });
    if (!disposed) {
      setState((previous) => ({ ...previous, live: true }));
    }

    const handleFocus = () => {
      if (document.visibilityState === 'visible') void refresh({ silent: true });
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void refresh({ silent: true });
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);

    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh({ silent: true });
    }, 30_000);

    return () => {
      disposed = true;
      unsubscribe();
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.clearInterval(poll);
    };
  }, [concertId, live, refresh]);

  return { ...state, refresh };
}
