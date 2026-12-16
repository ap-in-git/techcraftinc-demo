import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { TicketTierId } from '../../types/concert';
import { emptyQuantities, isTicketTierId, TIER_IDS } from '../../utils/ticket';

const STORAGE_KEY = 'colosseum-live.selection.v1';

interface PersistedSelection {
  concertId: string | null;
  quantities: Record<TicketTierId, number>;
  activeHoldId: string | null;
}

interface TicketSelectionContextValue {
  concertId: string | null;
  quantities: Record<TicketTierId, number>;
  activeTier: TicketTierId | null;
  hoveredTier: TicketTierId | null;
  activeHoldId: string | null;
  setConcert: (concertId: string) => void;
  setQuantity: (tierId: TicketTierId, quantity: number) => void;
  increment: (tierId: TicketTierId, max: number) => void;
  decrement: (tierId: TicketTierId) => void;
  clearTier: (tierId: TicketTierId) => void;
  focusTier: (tierId: TicketTierId | null) => void;
  hoverTier: (tierId: TicketTierId | null) => void;
  setActiveHoldId: (holdId: string | null) => void;
  resetSelection: () => void;
  /** Rehydrates quantities from an authoritative booking (e.g. after a reload on checkout). */
  hydrateSelection: (concertId: string, quantities: Record<TicketTierId, number>) => void;
}

const TicketSelectionContext = createContext<TicketSelectionContextValue | null>(null);

function sanitizeQuantities(input: unknown): Record<TicketTierId, number> {
  const result = emptyQuantities();
  if (!input || typeof input !== 'object') return result;
  for (const tierId of TIER_IDS) {
    const raw = (input as Record<string, unknown>)[tierId];
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      result[tierId] = Math.max(0, Math.min(99, Math.floor(raw)));
    }
  }
  return result;
}

function readPersistedSelection(): PersistedSelection {
  const fallback: PersistedSelection = {
    concertId: null,
    quantities: emptyQuantities(),
    activeHoldId: null,
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedSelection>;
    return {
      concertId: typeof parsed.concertId === 'string' ? parsed.concertId : null,
      quantities: sanitizeQuantities(parsed.quantities),
      activeHoldId: typeof parsed.activeHoldId === 'string' ? parsed.activeHoldId : null,
    };
  } catch {
    return fallback;
  }
}

export function TicketSelectionProvider({ children }: { children: ReactNode }) {
  const [initial] = useState(readPersistedSelection);
  const [concertId, setConcertId] = useState<string | null>(initial.concertId);
  const [quantities, setQuantities] = useState<Record<TicketTierId, number>>(initial.quantities);
  const [activeHoldId, setActiveHoldIdState] = useState<string | null>(initial.activeHoldId);
  const [activeTier, setActiveTier] = useState<TicketTierId | null>(null);
  const [hoveredTier, setHoveredTier] = useState<TicketTierId | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const payload: PersistedSelection = { concertId, quantities, activeHoldId };
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Selection still lives in memory if sessionStorage is unavailable.
    }
  }, [concertId, quantities, activeHoldId]);

  const setConcert = useCallback(
    (nextConcertId: string) => {
      if (concertId === nextConcertId) return;
      setConcertId(nextConcertId);
      setQuantities(emptyQuantities());
      setActiveHoldIdState(null);
      setActiveTier(null);
      setHoveredTier(null);
    },
    [concertId],
  );

  const setQuantity = useCallback((tierId: TicketTierId, quantity: number) => {
    if (!isTicketTierId(tierId)) return;
    const safe = Math.max(0, Math.min(99, Math.floor(Number.isFinite(quantity) ? quantity : 0)));
    setQuantities((previous) => (previous[tierId] === safe ? previous : { ...previous, [tierId]: safe }));
  }, []);

  const increment = useCallback((tierId: TicketTierId, max: number) => {
    const ceiling = Math.max(0, Math.min(99, Math.floor(max)));
    setQuantities((previous) => {
      const next = Math.min(ceiling, Math.max(0, previous[tierId] + 1));
      if (next === previous[tierId]) return previous;
      return { ...previous, [tierId]: next };
    });
  }, []);

  const decrement = useCallback((tierId: TicketTierId) => {
    setQuantities((previous) => {
      const next = Math.max(0, previous[tierId] - 1);
      if (next === previous[tierId]) return previous;
      return { ...previous, [tierId]: next };
    });
  }, []);

  const clearTier = useCallback((tierId: TicketTierId) => {
    setQuantities((previous) => (previous[tierId] === 0 ? previous : { ...previous, [tierId]: 0 }));
  }, []);

  const focusTier = useCallback((tierId: TicketTierId | null) => {
    setActiveTier(tierId && isTicketTierId(tierId) ? tierId : null);
  }, []);

  const hoverTier = useCallback((tierId: TicketTierId | null) => {
    setHoveredTier(tierId && isTicketTierId(tierId) ? tierId : null);
  }, []);

  const setActiveHoldId = useCallback((holdId: string | null) => {
    setActiveHoldIdState(holdId);
  }, []);

  const resetSelection = useCallback(() => {
    setConcertId(null);
    setQuantities(emptyQuantities());
    setActiveHoldIdState(null);
    setActiveTier(null);
    setHoveredTier(null);
  }, []);

  const hydrateSelection = useCallback(
    (nextConcertId: string, nextQuantities: Record<TicketTierId, number>) => {
      setConcertId(nextConcertId);
      setQuantities(sanitizeQuantities(nextQuantities));
      setActiveTier(null);
      setHoveredTier(null);
    },
    [],
  );

  const value = useMemo<TicketSelectionContextValue>(
    () => ({
      concertId,
      quantities,
      activeTier,
      hoveredTier,
      activeHoldId,
      setConcert,
      setQuantity,
      increment,
      decrement,
      clearTier,
      focusTier,
      hoverTier,
      setActiveHoldId,
      resetSelection,
      hydrateSelection,
    }),
    [
      concertId,
      quantities,
      activeTier,
      hoveredTier,
      activeHoldId,
      setConcert,
      setQuantity,
      increment,
      decrement,
      clearTier,
      focusTier,
      hoverTier,
      setActiveHoldId,
      resetSelection,
      hydrateSelection,
    ],
  );

  return <TicketSelectionContext.Provider value={value}>{children}</TicketSelectionContext.Provider>;
}

export function useTicketSelection(): TicketSelectionContextValue {
  const context = useContext(TicketSelectionContext);
  if (!context) {
    throw new Error('useTicketSelection must be used inside a TicketSelectionProvider');
  }
  return context;
}
