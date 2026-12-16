import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  Check,
  MapPin,
  MousePointer2,
  RotateCcw,
  Ticket,
  X,
} from 'lucide-react';
import { Suspense, lazy, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { TicketAvailability } from '../components/TicketAvailability';
import { Navbar } from '../components/layout/Navbar';
import { LoadingScreen } from '../components/ui/LoadingScreen';
import { useTicketSelection } from '../features/tickets/TicketSelectionContext';
import { useConcerts } from '../hooks/useConcerts';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useTicketCatalog } from '../hooks/useTicketCatalog';
import { useWebGLSupport } from '../hooks/useWebGLSupport';
import type { TicketTier, TicketTierId } from '../types/concert';
import { cn } from '../utils/cn';
import { formatMoney } from '../utils/currency';
import { formatEventDateLong, formatEventTime } from '../utils/date';
import { isTicketTierId, TIER_META } from '../utils/ticket';
import { TIER_COLORS } from '../three/materials/palette';

const ColosseumScene = lazy(() => import('../three/scenes/ColosseumScene'));

function startingPrice(tiers: TicketTier[]): number | null {
  const selectable = tiers.filter((tier) => tier.status !== 'sold_out');
  const pool = selectable.length > 0 ? selectable : tiers;
  if (pool.length === 0) return null;
  return Math.min(...pool.map((tier) => tier.priceCents));
}

export default function ArenaPage() {
  useDocumentTitle('The Arena — Explore in 3D');
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const zoneParam = searchParams.get('zone');
  const webglSupported = useWebGLSupport();

  const { activeTier, hoveredTier, focusTier, hoverTier } = useTicketSelection();
  const [resetSignal, setResetSignal] = useState(0);
  const appliedZoneRef = useRef<string>('');

  const { data: concerts, loading: concertsLoading, error: concertsError, retry: retryConcerts } = useConcerts();
  const featured = useMemo(
    () => concerts?.find((concert) => concert.featured) ?? concerts?.[0] ?? null,
    [concerts],
  );
  const { catalog, loading: catalogLoading, error: catalogError, refresh: refreshCatalog } = useTicketCatalog(featured?.id, {
    live: true,
  });

  useLayoutEffect(() => {
    const key = zoneParam ?? '';
    if (appliedZoneRef.current === key) return;
    appliedZoneRef.current = key;
    focusTier(isTicketTierId(zoneParam) ? zoneParam : null);
  }, [zoneParam, focusTier]);

  const selectZone = (tierId: TicketTierId | null) => {
    focusTier(tierId);
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (tierId) next.set('zone', tierId);
        else next.delete('zone');
        return next;
      },
      { replace: true },
    );
  };

  const resetView = () => {
    selectZone(null);
    setResetSignal((value) => value + 1);
  };

  const activeTierInfo = catalog?.tiers.find((tier) => tier.id === activeTier) ?? null;
  const minPrice = catalog ? startingPrice(catalog.tiers) : null;

  const chooseTier = () => {
    if (!featured || !activeTier) return;
    navigate(`/concerts/${featured.slug}/tickets?tier=${activeTier}`);
  };

  return (
    <div className="min-h-screen bg-ink" data-testid="arena-page">
      <Navbar />

      <section
        className="scene-shell relative h-[calc(100vh-76px)] min-h-[720px] overflow-hidden"
        aria-label="Explore the 3D arena"
        onMouseLeave={() => hoverTier(null)}
      >
        <div className={cn('absolute inset-0', webglSupported ? 'z-0' : 'z-[6]')}>
          <Suspense fallback={<LoadingScreen variant="scene" message="Raising the amphitheatre" />}>
            <ColosseumScene
              mode="arena"
              focusTier={activeTier}
              selectedTier={activeTier}
              hoveredTier={hoveredTier}
              showLabels
              resetSignal={resetSignal}
              onHoverTier={hoverTier}
              onSelectTier={(tierId) => selectZone(tierId)}
            />
          </Suspense>
        </div>
        <div className="scene-vignette z-[4]" aria-hidden="true" />

        {/* Top + bottom scrims for legible overlay UI */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 z-[5] h-[34%] bg-[linear-gradient(180deg,rgba(9,8,7,0.9)_0%,rgba(9,8,7,0.42)_55%,transparent_100%)]"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 z-[5] h-[46%] bg-[linear-gradient(0deg,rgba(9,8,7,0.96)_0%,rgba(9,8,7,0.62)_45%,transparent_100%)]"
          aria-hidden="true"
        />

        {/* Heading */}
        <div className="pointer-events-none absolute left-[var(--gutter)] top-8 z-20 max-w-[560px]">
          <p className="eyebrow">Explore in 3D · The Amphitheatrum</p>
          <h1 className="mt-4 font-display text-[52px] font-medium leading-[0.92] text-cream xl:text-[62px]">
            A stage worthy of <span className="italic text-gold-bright">emperors.</span>
          </h1>
          <p className="mt-3 max-w-[42ch] text-[13px] leading-relaxed text-[rgba(245,240,232,0.66)]">
            Drag to orbit the amphitheatre, scroll to zoom, and select a glowing seating zone to see what awaits.
          </p>
        </div>

        {/* Reset view */}
        <div className="absolute right-[var(--gutter)] top-8 z-20">
          <button
            type="button"
            onClick={resetView}
            className="inline-flex h-9 items-center gap-2 border border-line-strong bg-[rgba(14,13,11,0.9)] px-3.5 text-[9.5px] font-bold uppercase tracking-[0.15em] text-[rgba(245,240,232,0.82)] backdrop-blur-[5px] transition-colors hover:border-[rgba(214,173,101,0.5)] hover:text-gold-bright"
            data-testid="arena-reset-view"
          >
            <RotateCcw size={13} aria-hidden="true" />
            Reset View
          </button>
        </div>

        {/* Bottom overlays */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex items-end justify-between gap-6 p-6">
          {/* Zone selector */}
          <div className="pointer-events-auto">
            <div className="mb-2.5 flex items-center gap-2 text-[9.5px] font-bold uppercase tracking-[0.2em] text-[rgba(245,240,232,0.52)]">
              <MousePointer2 size={12} aria-hidden="true" />
              Select a seating zone
            </div>
            <div className="flex items-stretch gap-2.5" role="group" aria-label="Seating zones">
              {catalog
                ? catalog.tiers.map((tier, index) => {
                    const selected = activeTier === tier.id;
                    const hovered = hoveredTier === tier.id;
                    const meta = TIER_META[tier.id];
                    return (
                      <button
                        key={tier.id}
                        type="button"
                        onClick={() => selectZone(tier.id)}
                        onMouseEnter={() => hoverTier(tier.id)}
                        onMouseLeave={() => hoverTier(null)}
                        aria-pressed={selected}
                        className={`group relative w-[188px] overflow-hidden border px-4 pb-3.5 pt-3.5 text-left backdrop-blur-[6px] transition-[border-color,background-color,transform] duration-300 ${
                          selected
                            ? 'border-[color:var(--tier-accent)] bg-[rgba(22,19,15,0.96)]'
                            : hovered
                              ? 'border-[rgba(214,173,101,0.4)] bg-[rgba(19,17,14,0.94)]'
                              : 'border-line-strong bg-[rgba(14,13,11,0.9)]'
                        }`}
                        style={{ '--tier-accent': TIER_COLORS[tier.id] } as CSSProperties}
                        data-testid={`arena-zone-${tier.id}`}
                      >
                        <span
                          className="absolute inset-y-0 left-0 w-[3px]"
                          style={{ backgroundColor: meta.accent, opacity: selected ? 1 : hovered ? 0.8 : 0.45 }}
                          aria-hidden="true"
                        />
                        <span className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-2">
                            <span className="font-mark text-[9px] font-semibold text-muted-2">0{index + 1}</span>
                            <span
                              className="h-[6px] w-[6px] rounded-full"
                              style={{
                                backgroundColor: TIER_COLORS[tier.id],
                                boxShadow: hovered || selected ? `0 0 9px ${TIER_COLORS[tier.id]}` : undefined,
                              }}
                              aria-hidden="true"
                            />
                          </span>
                          <span className="text-[8.5px] font-bold uppercase tracking-[0.15em] text-muted-2">
                            {tier.status === 'sold_out' ? 'Sold out' : tier.status === 'limited' ? 'Limited' : 'Available'}
                          </span>
                        </span>
                        <span className="mt-2.5 flex items-end justify-between gap-2">
                          <span className="font-display text-[24px] font-medium leading-none text-cream">
                            {tier.id === 'ga' ? 'General Admission' : tier.name}
                          </span>
                        </span>
                        <span className="mt-2 flex items-center justify-between gap-2 border-t border-line pt-2">
                          <span className="font-display text-[20px] font-medium leading-none text-gold-bright">
                            {formatMoney(tier.priceCents, tier.currency)}
                          </span>
                          <span className="text-[9px] font-semibold uppercase tracking-[0.12em] text-muted">
                            {tier.status === 'sold_out'
                              ? 'No tickets'
                              : tier.availableQuantity !== null
                                ? `${tier.availableQuantity.toLocaleString()} left`
                                : 'Available'}
                          </span>
                        </span>
                      </button>
                    );
                  })
                : [0, 1, 2].map((index) => (
                    <div key={index} className="skeleton h-[124px] w-[188px] border border-line" aria-hidden="true" />
                  ))}
            </div>
          </div>

          {/* Context panel */}
          <div className="pointer-events-auto w-[356px] shrink-0">
            <AnimatePresence mode="wait">
              {activeTierInfo ? (
                <motion.div
                  key={activeTierInfo.id}
                  initial={{ opacity: 0, y: 16, x: 8 }}
                  animate={{ opacity: 1, y: 0, x: 0 }}
                  exit={{ opacity: 0, y: 12 }}
                  transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                  className="relative border border-line-strong bg-[rgba(17,16,14,0.95)] shadow-[0_26px_70px_rgba(0,0,0,0.6)] backdrop-blur-[6px]"
                  data-testid="arena-zone-panel"
                >
                  <span
                    className="absolute inset-x-0 top-0 h-[3px]"
                    style={{ backgroundColor: TIER_COLORS[activeTierInfo.id] }}
                    aria-hidden="true"
                  />
                  <div className="px-5 pb-5 pt-5">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <p
                          className="text-[9px] font-bold uppercase tracking-[0.2em]"
                          style={{ color: TIER_COLORS[activeTierInfo.id] }}
                        >
                          Zone {TIER_META[activeTierInfo.id].roman} · {TIER_META[activeTierInfo.id].zonePosition}
                        </p>
                        <h2 className="mt-1.5 font-display text-[32px] font-medium leading-none text-cream">
                          {activeTierInfo.name}
                        </h2>
                      </div>
                      <div className="flex items-start gap-2">
                        <div className="text-right">
                          <span className="font-display text-[32px] font-medium leading-none text-cream">
                            {formatMoney(activeTierInfo.priceCents, activeTierInfo.currency)}
                          </span>
                          <span className="mt-1 block whitespace-nowrap text-[8.5px] font-semibold uppercase tracking-[0.13em] text-muted-2">
                            {activeTierInfo.currency} / ticket
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => selectZone(null)}
                          className="-mr-1 -mt-1 flex h-7 w-7 items-center justify-center text-muted transition-colors hover:text-cream"
                          aria-label="Close zone details"
                        >
                          <X size={15} aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    <p className="mt-3 text-[12.5px] leading-[1.6] text-muted">{activeTierInfo.description}</p>
                    <div className="mt-3.5">
                      <TicketAvailability tier={activeTierInfo} />
                    </div>

                    <ul className="mt-4 space-y-2 border-t border-line pt-4">
                      {activeTierInfo.perks.map((perk) => (
                        <li key={perk} className="flex items-start gap-2.5 text-[12px] leading-snug text-[rgba(245,240,232,0.76)]">
                          <Check size={13} className="mt-[2px] shrink-0" style={{ color: TIER_COLORS[activeTierInfo.id] }} aria-hidden="true" />
                          {perk}
                        </li>
                      ))}
                    </ul>

                    {featured ? (
                      <button
                        type="button"
                        onClick={chooseTier}
                        className="btn btn-primary btn-block mt-5 px-4 text-[11px] tracking-[0.13em]"
                        data-testid="arena-choose-tier"
                      >
                        Choose {TIER_META[activeTierInfo.id].shortLabel} Seats
                        <ArrowRight size={14} aria-hidden="true" />
                      </button>
                    ) : null}
                    {featured ? (
                      <p className="mt-2.5 text-center text-[10.5px] text-muted-2">
                        {featured.title} · {formatEventDateLong(featured.startsAt)}
                      </p>
                    ) : null}
                  </div>
                </motion.div>
              ) : (
                <motion.div
                  key="next-performance"
                  initial={{ opacity: 0, y: 16, x: 8 }}
                  animate={{ opacity: 1, y: 0, x: 0 }}
                  exit={{ opacity: 0, y: 12 }}
                  transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                  className="border border-line-strong bg-[rgba(17,16,14,0.95)] shadow-[0_26px_70px_rgba(0,0,0,0.6)] backdrop-blur-[6px]"
                  data-testid="arena-next-panel"
                >
                  {concertsLoading ? (
                    <div className="space-y-4 p-6" aria-hidden="true">
                      <div className="skeleton h-3 w-28" />
                      <div className="skeleton h-9 w-48" />
                      <div className="skeleton h-4 w-full" />
                      <div className="skeleton h-11 w-full" />
                    </div>
                  ) : concertsError || !featured ? (
                    <div className="p-6 text-center">
                      <p className="font-display text-[24px] text-cream">The season is taking a bow</p>
                      <p className="mt-2 text-[12px] leading-relaxed text-muted">
                        {concertsError?.message ?? 'Concert information is unavailable right now.'}
                      </p>
                      <button type="button" onClick={retryConcerts} className="btn btn-surface btn-sm mt-4">
                        Try again
                      </button>
                    </div>
                  ) : (
                    <div className="p-5">
                      <p className="eyebrow eyebrow--plain text-[9.5px]">Next Performance · Season Opener</p>
                      <div className="mt-3.5 flex items-start gap-4">
                        <img src={featured.image} alt="" className="h-[92px] w-[82px] shrink-0 border border-line object-cover" />
                        <div className="min-w-0">
                          <h2 className="font-display text-[29px] font-medium leading-[0.98] text-cream">{featured.title}</h2>
                          <p className="mt-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-gold">{featured.artist}</p>
                          <p className="mt-2.5 flex items-center gap-2 text-[11.5px] text-muted">
                            <CalendarDays size={13} className="shrink-0 text-sandstone" aria-hidden="true" />
                            {formatEventDateLong(featured.startsAt)} · {formatEventTime(featured.startsAt)}
                          </p>
                          <p className="mt-1.5 flex items-center gap-2 text-[11.5px] text-muted">
                            <MapPin size={13} className="shrink-0 text-sandstone" aria-hidden="true" />
                            {featured.venue.name}, {featured.venue.city}
                          </p>
                        </div>
                      </div>

                      <div className="mt-4 flex items-center justify-between gap-4 border-t border-line pt-4">
                        <div>
                          <span className="block text-[9px] font-bold uppercase tracking-[0.18em] text-muted-2">Tickets from</span>
                          <span className="font-display text-[27px] font-medium leading-none text-cream">
                            {catalogLoading ? (
                              <span className="skeleton mt-1 inline-block h-[24px] w-[64px]" />
                            ) : catalogError ? (
                              <button type="button" onClick={() => void refreshCatalog()} className="text-[13px] text-gold underline underline-offset-4">
                                Refresh
                              </button>
                            ) : minPrice !== null ? (
                              formatMoney(minPrice, catalog?.currency ?? featured.currency)
                            ) : (
                              'Sold out'
                            )}
                          </span>
                        </div>
                        <Link to={`/concerts/${featured.slug}/tickets`} className="btn btn-primary" data-testid="arena-book-tickets">
                          <Ticket size={15} aria-hidden="true" />
                          Book Tickets
                          <ArrowUpRight size={14} aria-hidden="true" />
                        </Link>
                      </div>
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </section>
    </div>
  );
}
