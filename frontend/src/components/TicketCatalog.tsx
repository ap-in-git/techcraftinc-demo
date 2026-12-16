import { CircleAlert, RefreshCw, Wifi, X } from 'lucide-react';
import type { TicketCatalogResponse, TicketTierId } from '../types/concert';
import { cn } from '../utils/cn';
import { TicketTierCard } from './TicketTierCard';

export interface CatalogNotice {
  id: number;
  message: string;
}

interface TicketCatalogProps {
  catalog: TicketCatalogResponse;
  quantities: Record<TicketTierId, number>;
  activeTier: TicketTierId | null;
  hoveredTier: TicketTierId | null;
  live: boolean;
  refreshing?: boolean;
  lastSyncedAt?: number | null;
  syncWarning?: string | null;
  notice?: CatalogNotice | null;
  onDismissNotice?: () => void;
  onRefresh?: () => void;
  onSelectTier: (tierId: TicketTierId) => void;
  onHoverTier: (tierId: TicketTierId | null) => void;
  onQuantityChange: (tierId: TicketTierId, quantity: number) => void;
}

function formatSyncedTime(timestamp: number | null | undefined): string | null {
  if (!timestamp) return null;
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return null;
  }
}

export function TicketCatalog({
  catalog,
  quantities,
  activeTier,
  hoveredTier,
  live,
  refreshing = false,
  lastSyncedAt,
  syncWarning,
  notice,
  onDismissNotice,
  onRefresh,
  onSelectTier,
  onHoverTier,
  onQuantityChange,
}: TicketCatalogProps) {
  const syncedTime = formatSyncedTime(lastSyncedAt);
  const maxPerOrder = catalog.tiers[0]?.maxPerOrder;

  return (
    <section aria-label="Ticket catalog" data-testid="ticket-catalog">
      <div className="px-6 pb-4 pt-5 xl:px-7">
        <div className="flex items-center justify-between gap-4">
          <p className="eyebrow eyebrow--plain text-[10px]">Step 01 · Seats</p>
          <div
            className="flex items-center gap-2 text-[9.5px] font-bold uppercase tracking-[0.14em] text-muted"
            title={syncedTime ? `Availability last synced at ${syncedTime}` : 'Live availability feed'}
          >
            <span className="relative flex h-2 w-2" aria-hidden="true">
              <span className={cn('absolute inline-flex h-full w-full rounded-full bg-success opacity-50', live && 'animate-ping')} />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-success" />
            </span>
            {refreshing ? 'Syncing…' : live ? 'Live availability' : 'Availability'}
            {syncedTime ? <span className="hidden font-medium normal-case tracking-normal text-muted-2 2xl:inline">· {syncedTime}</span> : null}
          </div>
        </div>

        <div className="mt-2.5">
          <h2 className="font-display text-[31px] font-medium leading-none text-cream">Choose your tickets</h2>
          <p className="mt-2 max-w-[52ch] text-[12px] leading-relaxed text-muted">
            Pick a tier below or select a glowing seating zone in the arena. Both stay perfectly in sync.
          </p>
          <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[9.5px] font-semibold uppercase tracking-[0.14em] text-muted-2">
            <Wifi size={12} className="text-gold/80" aria-hidden="true" />
            Prices in {catalog.currency}
            {maxPerOrder ? <span>· Up to {maxPerOrder} tickets per tier</span> : null}
            <span>· Counts confirmed at checkout</span>
          </p>
        </div>

        {/* Inline notices: availability adjustments or sync problems */}
        <div aria-live="polite" className="space-y-2">
          {notice ? (
            <div
              role="status"
              className="mt-3.5 flex items-start gap-2.5 border border-[rgba(214,173,101,0.4)] bg-[rgba(214,173,101,0.09)] px-3.5 py-2.5 text-[12px] leading-relaxed text-gold-bright"
              data-testid="availability-notice"
            >
              <CircleAlert size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
              <p className="flex-1">{notice.message}</p>
              {onDismissNotice ? (
                <button
                  type="button"
                  onClick={onDismissNotice}
                  className="mt-0.5 text-gold/80 transition-colors hover:text-cream"
                  aria-label="Dismiss availability notice"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          ) : null}

          {syncWarning ? (
            <div
              role="status"
              className="mt-3.5 flex items-start gap-2.5 border border-line-strong bg-surface-2 px-3.5 py-2.5 text-[12px] leading-relaxed text-muted"
            >
              <CircleAlert size={15} className="mt-0.5 shrink-0 text-gold" aria-hidden="true" />
              <p className="flex-1">{syncWarning}</p>
              {onRefresh ? (
                <button
                  type="button"
                  onClick={onRefresh}
                  className="mt-0.5 inline-flex shrink-0 items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-gold transition-colors hover:text-gold-bright"
                >
                  <RefreshCw size={12} aria-hidden="true" />
                  Retry
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      <div className="space-y-3 px-6 pb-6 xl:px-7">
        {catalog.tiers.map((tier) => (
          <TicketTierCard
            key={tier.id}
            tier={tier}
            quantity={quantities[tier.id] ?? 0}
            selected={activeTier === tier.id}
            hovered={hoveredTier === tier.id}
            testId={tier.id}
            onSelect={() => onSelectTier(tier.id)}
            onHover={(hovering) => onHoverTier(hovering ? tier.id : null)}
            onQuantityChange={(quantity) => onQuantityChange(tier.id, quantity)}
          />
        ))}
      </div>
    </section>
  );
}
