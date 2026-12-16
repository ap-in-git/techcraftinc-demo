import { AnimatePresence, motion } from 'framer-motion';
import { ChevronLeft, MousePointer2, RotateCcw } from 'lucide-react';
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { BookingSummary, type SummaryItem } from '../components/BookingSummary';
import { TicketCatalog, type CatalogNotice } from '../components/TicketCatalog';
import { Navbar } from '../components/layout/Navbar';
import { ErrorState } from '../components/ui/ErrorState';
import { LoadingScreen } from '../components/ui/LoadingScreen';
import { TicketZonePanelSlot } from '../features/tickets/TicketZonePanel';
import { useTicketSelection } from '../features/tickets/TicketSelectionContext';
import { useConcert } from '../hooks/useConcerts';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useTicketCatalog } from '../hooks/useTicketCatalog';
import { useWebGLSupport } from '../hooks/useWebGLSupport';
import { bookingService } from '../services/bookingService';
import { toApiError } from '../services/api/errors';
import { getCurrentUser } from '../services/userService';
import type { TicketTierId } from '../types/concert';
import { cn } from '../utils/cn';
import { createIdempotencyKey } from '../utils/id';
import { formatMoney } from '../utils/currency';
import { formatEventDate, formatEventTime } from '../utils/date';
import { emptyQuantities, getMaxSelectable, isTicketTierId, TIER_META } from '../utils/ticket';
import { TIER_COLORS } from '../three/materials/palette';

const ColosseumScene = lazy(() => import('../three/scenes/ColosseumScene'));
const EMPTY_QUANTITIES = emptyQuantities();

const ORDER_TIERS: TicketTierId[] = ['vip', 'front-row', 'ga'];

export default function TicketsPage() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const tierParam = searchParams.get('tier');
  const webglSupported = useWebGLSupport();

  const { data: concert, loading, error, retry } = useConcert(slug);
  const {
    catalog,
    loading: catalogLoading,
    error: catalogError,
    syncWarning,
    refreshing,
    live,
    lastSyncedAt,
    refresh,
  } = useTicketCatalog(concert?.id, { live: true });

  const selection = useTicketSelection();
  const {
    concertId: selectionConcertId,
    quantities: selectionQuantities,
    activeTier,
    hoveredTier,
    setConcert,
    setQuantity,
    focusTier,
    hoverTier,
    setActiveHoldId,
  } = selection;

  const [resetSignal, setResetSignal] = useState(0);
  const [continuing, setContinuing] = useState(false);
  const [holdError, setHoldError] = useState<string | null>(null);
  const [notice, setNotice] = useState<CatalogNotice | null>(() => {
    const flash = (location.state as { flash?: string } | null)?.flash;
    return flash ? { id: Date.now(), message: flash } : null;
  });
  const continuingRef = useRef(false);
  const idempotencyRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const appliedQueryRef = useRef<string>('');

  useDocumentTitle(concert ? `Choose seats — ${concert.title}` : undefined);

  const effectiveQuantities = useMemo(
    () => (concert && selectionConcertId === concert.id ? selectionQuantities : EMPTY_QUANTITIES),
    [concert, selectionConcertId, selectionQuantities],
  );

  // ---------------------------------------------------------------------------
  // Sync shared state with the concert in the URL and with `?tier=`
  // ---------------------------------------------------------------------------
  useLayoutEffect(() => {
    if (!concert) return;
    setConcert(concert.id);
  }, [concert, setConcert]);

  useLayoutEffect(() => {
    if (!concert) return;
    const key = `${concert.id}|${tierParam ?? ''}`;
    if (appliedQueryRef.current === key) return;
    appliedQueryRef.current = key;
    focusTier(isTicketTierId(tierParam) ? tierParam : null);
  }, [concert, tierParam, focusTier]);

  // Keep the URL in sync when a zone is chosen in 3D or in the catalog.
  const handleFocusTier = useCallback(
    (tierId: TicketTierId | null) => {
      focusTier(tierId);
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          if (tierId) next.set('tier', tierId);
          else next.delete('tier');
          return next;
        },
        { replace: true },
      );
    },
    [focusTier, setSearchParams],
  );

  const handleShowOverview = useCallback(() => {
    handleFocusTier(null);
    setResetSignal((value) => value + 1);
  }, [handleFocusTier]);

  // ---------------------------------------------------------------------------
  // Availability reconciliation: clamp quantities when live stock drops
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (!catalog || selectionConcertId !== catalog.concertId) return;
    const adjustments: string[] = [];

    for (const tier of catalog.tiers) {
      const current = selectionQuantities[tier.id] ?? 0;
      const max = getMaxSelectable(tier);
      if (current > max) {
        setQuantity(tier.id, max);
        if (max === 0) {
          adjustments.push(`${tier.name} is now sold out and was removed from your selection.`);
        } else {
          adjustments.push(
            `Only ${max} ${tier.name} ${max === 1 ? 'ticket remains' : 'tickets remain'}, so your quantity was adjusted to ${max}.`,
          );
        }
      }
    }

    if (adjustments.length > 0) {
      setNotice({
        id: Date.now(),
        message: `Tickets are moving quickly. ${adjustments.join(' ')} Please review your selection.`,
      });
    }
  }, [catalog, selectionConcertId, selectionQuantities, setQuantity]);

  // ---------------------------------------------------------------------------
  // Derived order data
  // ---------------------------------------------------------------------------
  const summaryItems: SummaryItem[] = useMemo(() => {
    if (!catalog) return [];
    return ORDER_TIERS.flatMap((tierId) => {
      const tier = catalog.tiers.find((entry) => entry.id === tierId);
      if (!tier) return [];
      const qty = effectiveQuantities[tierId] ?? 0;
      if (qty <= 0) return [];
      return [
        {
          tierId,
          tierName: tier.name,
          qty,
          unitPriceCents: tier.priceCents,
          lineTotalCents: tier.priceCents * qty,
        },
      ];
    });
  }, [catalog, effectiveQuantities]);

  const itemsKey = summaryItems.map((item) => `${item.tierId}:${item.qty}`).join('|');
  const activeTierInfo = catalog?.tiers.find((tier) => tier.id === activeTier) ?? null;

  // Clear stale booking errors once the user changes their selection.
  useEffect(() => {
    setHoldError(null);
  }, [itemsKey]);

  // ---------------------------------------------------------------------------
  // Hold creation -> checkout
  // ---------------------------------------------------------------------------
  const handleContinue = async () => {
    if (!concert || !catalog || continuingRef.current) return;
    const items = ORDER_TIERS.flatMap((tierId) => {
      const qty = effectiveQuantities[tierId] ?? 0;
      return qty > 0 ? [{ tierId, qty }] : [];
    });
    if (items.length === 0) return;

    continuingRef.current = true;
    setContinuing(true);
    setHoldError(null);

    const fingerprint = `${concert.id}|${items.map((item) => `${item.tierId}:${item.qty}`).join(',')}`;
    if (!idempotencyRef.current || idempotencyRef.current.fingerprint !== fingerprint) {
      idempotencyRef.current = { fingerprint, key: createIdempotencyKey('hold') };
    }

    try {
      const user = await getCurrentUser();
      const booking = await bookingService.createHold(
        { concertId: concert.id, items },
        { userId: user.id, idempotencyKey: idempotencyRef.current.key },
      );
      idempotencyRef.current = null;

      if (booking.status !== 'PENDING_PAYMENT') {
        await refresh({ silent: true });
        setHoldError('That reservation is no longer active. Please review the latest availability and try again.');
        return;
      }

      setActiveHoldId(booking.id);
      navigate(`/checkout?hold=${encodeURIComponent(booking.id)}`);
    } catch (caught) {
      const apiError = toApiError(caught);
      setHoldError(apiError.message);
      // The server is the source of truth: always re-sync after a conflict.
      await refresh({ silent: true });
    } finally {
      continuingRef.current = false;
      setContinuing(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Loading / error gates
  // ---------------------------------------------------------------------------
  if (loading) {
    return (
      <>
        <Navbar />
        <LoadingScreen message="Preparing your evening" />
      </>
    );
  }

  if (error || !concert) {
    return (
      <div className="min-h-screen bg-ink">
        <Navbar />
        <div className="container-x">
          <ErrorState
            variant="page"
            title="We couldn’t open the ticket office"
            message={error?.message ?? 'This concert could not be found.'}
            code={error?.code}
            onRetry={error?.code === 'EVENT_NOT_FOUND' ? undefined : retry}
            action={
              <Link to="/#concerts" className="btn btn-primary btn-sm">
                Browse concerts
              </Link>
            }
          />
        </div>
      </div>
    );
  }

  const catalogReady = Boolean(catalog);

  return (
    <div className="min-h-screen bg-ink" data-testid="tickets-page">
      <Navbar />

      <div className="ticket-workspace grid h-[calc(100vh-76px)] min-h-[700px] grid-cols-[minmax(0,1.78fr)_minmax(360px,1fr)_minmax(268px,0.76fr)] overflow-hidden">
        {/* ============================== 3D ARENA ============================== */}
        <section
          className="scene-shell relative min-h-0 border-r border-line"
          aria-label="Interactive 3D arena"
          data-testid="scene-panel"
          onMouseLeave={() => hoverTier(null)}
        >
          <div className={cn('absolute inset-0', webglSupported ? 'z-0' : 'z-[6]')}>
            <Suspense fallback={<LoadingScreen variant="scene" message="Preparing the arena" />}>
              <ColosseumScene
                mode="tickets"
                focusTier={activeTier}
                selectedTier={activeTier}
                hoveredTier={hoveredTier}
                showLabels={catalogReady}
                resetSignal={resetSignal}
                onHoverTier={hoverTier}
                onSelectTier={handleFocusTier}
              />
            </Suspense>
          </div>
          <div className="scene-vignette z-[5]" aria-hidden="true" />

          {/* Concert chip + back link */}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-4 p-5">
            <div className="pointer-events-auto flex min-w-0 max-w-[calc(100%-124px)] items-center border border-line-strong bg-[rgba(14,13,11,0.9)] backdrop-blur-[5px]">
              <Link
                to={`/concerts/${concert.slug}`}
                className="flex h-[62px] w-11 shrink-0 items-center justify-center border-r border-line text-muted transition-colors hover:text-gold"
                aria-label="Back to concert details"
              >
                <ChevronLeft size={18} aria-hidden="true" />
              </Link>
              <img src={concert.image} alt="" className="ml-3 h-11 w-11 shrink-0 border border-line object-cover" />
              <div className="min-w-0 px-3.5 pr-5">
                <p className="truncate text-[12.5px] font-semibold leading-tight text-cream">{concert.title}</p>
                <p className="mt-0.5 truncate text-[10.5px] text-muted">
                  {concert.artist} · {formatEventDate(concert.startsAt)} · {formatEventTime(concert.startsAt)}
                </p>
              </div>
            </div>

            <div className="pointer-events-auto flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={handleShowOverview}
                className="inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap border border-line-strong bg-[rgba(14,13,11,0.9)] px-3.5 text-[9.5px] font-bold uppercase tracking-[0.15em] text-[rgba(245,240,232,0.82)] backdrop-blur-[5px] transition-colors hover:border-[rgba(214,173,101,0.5)] hover:text-gold-bright"
                data-testid="reset-camera"
                title="Return to the full arena view"
              >
                <RotateCcw size={13} aria-hidden="true" />
                Reset View
              </button>
            </div>
          </div>

          {/* Bottom overlays: zone panel or zone legend */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col items-center gap-3 px-4 pb-5">
            {activeTierInfo && catalogReady ? (
              <TicketZonePanelSlot
                tier={activeTierInfo}
                quantity={effectiveQuantities[activeTierInfo.id] ?? 0}
                onQuantityChange={(quantity) => setQuantity(activeTierInfo.id, quantity)}
                onShowOverview={handleShowOverview}
                onDeselect={handleShowOverview}
              />
            ) : catalogReady ? (
              <AnimatePresence>
                <motion.div
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 10 }}
                  transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                  className="pointer-events-auto flex items-center gap-1.5 border border-line-strong bg-[rgba(14,13,11,0.9)] p-1.5 backdrop-blur-[5px]"
                  role="group"
                  aria-label="Seating zones"
                  data-testid="zone-legend"
                >
                  {catalog?.tiers.map((tier) => (
                    <button
                      key={tier.id}
                      type="button"
                      onClick={() => handleFocusTier(tier.id)}
                      onMouseEnter={() => hoverTier(tier.id)}
                      onMouseLeave={() => hoverTier(null)}
                      className={`group flex items-center gap-2.5 px-3.5 py-2 text-left transition-colors duration-300 hover:bg-[rgba(245,240,232,0.05)] ${
                        hoveredTier === tier.id ? 'bg-[rgba(245,240,232,0.06)]' : ''
                      }`}
                      data-testid={`zone-legend-${tier.id}`}
                    >
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{
                          backgroundColor: TIER_COLORS[tier.id],
                          boxShadow: hoveredTier === tier.id ? `0 0 10px ${TIER_COLORS[tier.id]}` : undefined,
                        }}
                        aria-hidden="true"
                      />
                      <span>
                        <span className="block text-[10.5px] font-bold uppercase tracking-[0.14em] text-cream">
                          {TIER_META[tier.id].shortLabel}
                        </span>
                        <span className="mt-0.5 block font-display text-[15px] leading-none text-muted">
                          {tier.status === 'sold_out'
                            ? 'Sold out'
                            : `${formatMoney(tier.priceCents, tier.currency)} · ${tier.currency}`}
                        </span>
                      </span>
                    </button>
                  ))}
                </motion.div>
              </AnimatePresence>
            ) : null}

            {activeTierInfo ? null : (
              <p className="flex items-center gap-4 text-[9.5px] font-semibold uppercase tracking-[0.18em] text-[rgba(245,240,232,0.48)]">
                <span className="flex items-center gap-1.5">
                  <MousePointer2 size={12} aria-hidden="true" />
                  Drag to orbit
                </span>
                <span className="h-3 w-px bg-[rgba(245,240,232,0.18)]" aria-hidden="true" />
                <span>Scroll to zoom</span>
                <span className="h-3 w-px bg-[rgba(245,240,232,0.18)]" aria-hidden="true" />
                <span>Click a zone to focus</span>
              </p>
            )}
          </div>
        </section>

        {/* ============================== TICKET CATALOG ============================== */}
        <aside className="flex min-h-0 flex-col border-r border-line bg-ink" aria-label="Ticket catalog panel">
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-testid="catalog-panel">
            {catalogLoading && !catalog ? (
              <div className="space-y-4 px-6 py-6 xl:px-7" aria-hidden="true">
                <div className="skeleton h-4 w-28" />
                <div className="skeleton h-8 w-60" />
                <div className="skeleton h-4 w-full" />
                <div className="skeleton mt-6 h-[164px] w-full" />
                <div className="skeleton h-[164px] w-full" />
                <div className="skeleton h-[164px] w-full" />
              </div>
            ) : catalogError && !catalog ? (
              <div className="p-6">
                <ErrorState
                  title="Tickets could not be loaded"
                  message={catalogError.message}
                  code={catalogError.code}
                  onRetry={() => void refresh()}
                />
              </div>
            ) : catalog ? (
              <TicketCatalog
                catalog={catalog}
                quantities={effectiveQuantities}
                activeTier={activeTier}
                hoveredTier={hoveredTier}
                live={live}
                refreshing={refreshing}
                lastSyncedAt={lastSyncedAt}
                syncWarning={syncWarning}
                notice={notice}
                onDismissNotice={() => setNotice(null)}
                onRefresh={() => void refresh({ silent: true })}
                onSelectTier={(tierId) => handleFocusTier(tierId)}
                onHoverTier={hoverTier}
                onQuantityChange={(tierId, quantity) => setQuantity(tierId, quantity)}
              />
            ) : null}
          </div>
        </aside>

        {/* ============================== BOOKING SUMMARY ============================== */}
        <div className="flex min-h-0 flex-col bg-surface" data-testid="summary-panel">
          <BookingSummary
            concert={concert}
            items={summaryItems}
            mode="selection"
            onContinue={() => void handleContinue()}
            continuing={continuing}
            continueDisabled={!catalogReady}
            errorMessage={holdError}
            compact
          />
        </div>
      </div>
    </div>
  );
}
