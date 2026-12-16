import { AnimatePresence, motion } from 'framer-motion';
import { Orbit, X } from 'lucide-react';
import type { CSSProperties } from 'react';
import { TicketAvailability } from '../../components/TicketAvailability';
import { TicketQuantitySelector } from '../../components/TicketQuantitySelector';
import type { TicketTier } from '../../types/concert';
import { formatMoney } from '../../utils/currency';
import { getMaxSelectable, TIER_META } from '../../utils/ticket';

interface TicketZonePanelProps {
  tier: TicketTier;
  quantity: number;
  onQuantityChange: (quantity: number) => void;
  onShowOverview: () => void;
  onDeselect: () => void;
}

/** Info panel that slides up when a 3D seating zone is selected. */
export function TicketZonePanel({
  tier,
  quantity,
  onQuantityChange,
  onShowOverview,
  onDeselect,
}: TicketZonePanelProps) {
  const meta = TIER_META[tier.id];
  const maxSelectable = getMaxSelectable(tier);
  const soldOut = maxSelectable === 0;
  const subtotalCents = tier.priceCents * quantity;
  const style = { '--tier-accent': meta.accent } as CSSProperties;

  return (
    <motion.div
      initial={{ opacity: 0, y: 18, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 14, scale: 0.985 }}
      transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
      className="pointer-events-auto w-[min(440px,calc(100%-32px))] border border-line-strong bg-[rgba(17,16,14,0.95)] shadow-[0_26px_70px_rgba(0,0,0,0.6)] backdrop-blur-[6px]"
      style={style}
      data-testid="zone-panel"
      aria-live="polite"
    >
      <div className="h-[3px] w-full" style={{ backgroundColor: meta.accent }} aria-hidden="true" />
      <div className="px-5 pb-4 pt-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                className="h-[7px] w-[7px] rounded-full"
                style={{ backgroundColor: meta.accent, boxShadow: `0 0 10px ${meta.accent}` }}
                aria-hidden="true"
              />
              <span className="text-[9.5px] font-bold uppercase tracking-[0.2em]" style={{ color: meta.accent }}>
                Zone {meta.roman} · {meta.zonePosition}
              </span>
            </div>
            <h3 className="mt-1.5 font-display text-[30px] font-medium leading-none text-cream">{tier.name}</h3>
          </div>
          <div className="flex shrink-0 items-start gap-3">
            <div className="text-right">
              <span className="font-display text-[31px] font-medium leading-none text-cream">
                {formatMoney(tier.priceCents, tier.currency)}
              </span>
              <span className="mt-1 block text-[8.5px] font-semibold uppercase tracking-[0.16em] text-muted-2">
                {tier.currency} · per ticket
              </span>
            </div>
            <button
              type="button"
              onClick={onDeselect}
              className="-mr-1 -mt-1 flex h-7 w-7 items-center justify-center text-muted transition-colors hover:text-cream"
              aria-label="Close zone details"
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        </div>

        <p className="mt-2.5 text-[12px] leading-[1.55] text-muted">{tier.description}</p>

        <div className="mt-3.5 flex items-center justify-between gap-3 border-t border-line pt-3.5">
          {soldOut ? (
            <TicketAvailability tier={tier} />
          ) : (
            <div className="flex items-center gap-3">
              <TicketQuantitySelector
                value={quantity}
                max={maxSelectable}
                tierName={tier.name}
                testId={`zone-${tier.id}`}
                onChange={onQuantityChange}
              />
              <div>
                <TicketAvailability tier={tier} compact />
                <p className="mt-1 text-[10.5px] text-muted-2">
                  {quantity > 0 ? `${quantity} selected · ` : ''}
                  {formatMoney(subtotalCents, tier.currency)} subtotal
                </p>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={onShowOverview}
            className="inline-flex shrink-0 items-center gap-1.5 text-[9.5px] font-bold uppercase tracking-[0.15em] text-gold transition-colors hover:text-gold-bright"
          >
            <Orbit size={13} aria-hidden="true" />
            Full arena
          </button>
        </div>
      </div>
    </motion.div>
  );
}

/** Wrapper controlling the zone panel's enter/exit animation. */
export function TicketZonePanelSlot({
  tier,
  quantity,
  onQuantityChange,
  onShowOverview,
  onDeselect,
}: Omit<TicketZonePanelProps, 'tier'> & { tier: TicketTier | null }) {
  return (
    <AnimatePresence mode="wait">
      {tier ? (
        <TicketZonePanel
          key={tier.id}
          tier={tier}
          quantity={quantity}
          onQuantityChange={onQuantityChange}
          onShowOverview={onShowOverview}
          onDeselect={onDeselect}
        />
      ) : null}
    </AnimatePresence>
  );
}
