import { motion } from 'framer-motion';
import { Check, Crown } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { TicketTier } from '../types/concert';
import { cn } from '../utils/cn';
import { formatMoney } from '../utils/currency';
import {
  getAvailabilityDetail,
  getMaxSelectable,
  getStatusLabel,
  getStatusTone,
  TIER_META,
} from '../utils/ticket';
import { TicketQuantitySelector } from './TicketQuantitySelector';
import { StatusPill } from './ui/StatusPill';

interface TicketTierCardProps {
  tier: TicketTier;
  quantity: number;
  selected: boolean;
  hovered: boolean;
  testId?: string;
  onSelect: () => void;
  onHover: (hovering: boolean) => void;
  onQuantityChange: (quantity: number) => void;
}

export function TicketTierCard({
  tier,
  quantity,
  selected,
  hovered,
  testId,
  onSelect,
  onHover,
  onQuantityChange,
}: TicketTierCardProps) {
  const meta = TIER_META[tier.id];
  const maxSelectable = getMaxSelectable(tier);
  const soldOut = maxSelectable === 0;
  const subtotalCents = tier.priceCents * quantity;
  const isVip = tier.id === 'vip';
  const accentStyle = { '--tier-accent': meta.accent } as CSSProperties;

  return (
    <motion.article
      layout="position"
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      style={accentStyle}
      className={cn(
        'relative border bg-surface transition-[border-color,background-color,box-shadow] duration-300',
        selected
          ? 'border-[color:var(--tier-accent)] bg-[#1e1a15] shadow-[0_16px_40px_-28px_rgba(214,173,101,0.5)]'
          : hovered
            ? 'border-[rgba(214,173,101,0.34)] bg-[#1d1a16]'
            : 'border-line',
        isVip && !selected && !soldOut && 'bg-[linear-gradient(100deg,rgba(214,173,101,0.06),rgba(27,25,22,0)_42%)]',
        soldOut && 'opacity-80',
      )}
      data-testid={testId ? `tier-card-${testId}` : undefined}
      data-selected={selected}
    >
      <span
        className="absolute inset-y-0 left-0 w-[3px] transition-opacity duration-300"
        style={{ backgroundColor: meta.accent, opacity: selected ? 1 : hovered ? 0.8 : 0.42 }}
        aria-hidden="true"
      />

      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        aria-label={`Focus ${tier.name} in the 3D arena`}
        className="block w-full px-5 pb-4 pt-3.5 text-left outline-none focus-visible:bg-[rgba(214,173,101,0.06)]"
        data-testid={testId ? `tier-select-${testId}` : undefined}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
              <span
                className="flex h-[22px] min-w-[22px] items-center justify-center border px-1 font-mark text-[9px] font-semibold"
                style={{ borderColor: `${meta.accent}66`, color: meta.accent, backgroundColor: meta.accentMuted }}
                aria-hidden="true"
              >
                {meta.roman}
              </span>
              <span className="text-[9px] font-bold uppercase tracking-[0.18em]" style={{ color: meta.accent }}>
                {tier.id === 'ga' ? 'Outer floor & terraces' : tier.id === 'vip' ? 'Golden circle' : 'Bronze ring'}
              </span>
              {isVip ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-[rgba(214,173,101,0.3)] bg-[rgba(214,173,101,0.09)] px-2 py-[3px] text-[8px] font-extrabold uppercase tracking-[0.14em] text-gold-bright">
                  <Crown size={9} aria-hidden="true" />
                  Best view
                </span>
              ) : null}
            </div>
            <h3 className="mt-2 font-display text-[26px] font-medium leading-none text-cream">{tier.name}</h3>
          </div>

          <div className="shrink-0 text-right">
            <span className="font-display text-[33px] font-medium leading-none text-cream">
              {formatMoney(tier.priceCents, tier.currency)}
            </span>
            <span className="mt-1 block whitespace-nowrap text-[8.5px] font-semibold uppercase tracking-[0.15em] text-muted-2">
              {tier.currency} · per ticket
            </span>
          </div>
        </div>

        <p className="mt-2.5 max-w-[48ch] text-[12px] leading-[1.55] text-muted">{tier.description}</p>

        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <StatusPill tone={getStatusTone(tier.status)} dot={tier.status !== 'sold_out'}>
            {getStatusLabel(tier.status)}
          </StatusPill>
          <span className="text-[11px] leading-snug text-muted">
            {soldOut ? 'No tickets remaining for this performance' : getAvailabilityDetail(tier)}
          </span>
        </div>
      </button>

      {soldOut ? null : (
        <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <TicketQuantitySelector
              value={quantity}
              max={maxSelectable}
              size="sm"
              tierName={tier.name}
              testId={testId ? `tier-${testId}` : undefined}
              onChange={onQuantityChange}
            />
            <span className="hidden text-[10px] leading-snug text-muted-2 2xl:inline">
              {tier.availableQuantity !== null ? `Max ${maxSelectable} per order` : 'Limit at checkout'}
            </span>
          </div>

          <div className="shrink-0 text-right" aria-live="polite">
            <span className="block text-[8.5px] font-bold uppercase tracking-[0.16em] text-muted-2">Subtotal</span>
            <span
              className={cn(
                'mt-0.5 block font-display text-[22px] font-medium leading-none tabular-nums transition-colors',
                quantity > 0 ? 'text-cream' : 'text-muted-2',
              )}
              data-testid={testId ? `tier-subtotal-${testId}` : undefined}
            >
              {quantity > 0 ? formatMoney(subtotalCents, tier.currency) : '—'}
            </span>
          </div>
        </div>
      )}

      {/* Selection check mark */}
      <motion.span
        className="pointer-events-none absolute right-0 top-0 flex h-6 w-6 items-center justify-center"
        style={{ backgroundColor: selected ? meta.accent : 'transparent' }}
        animate={{ opacity: selected ? 1 : 0, scale: selected ? 1 : 0.6 }}
        transition={{ duration: 0.2 }}
        aria-hidden="true"
      >
        <Check size={13} strokeWidth={3} className="text-[#17130d]" />
      </motion.span>
    </motion.article>
  );
}
