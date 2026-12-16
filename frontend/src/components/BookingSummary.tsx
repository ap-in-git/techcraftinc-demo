import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, CircleAlert, Lock, Trash2 } from 'lucide-react';
import type { PriceBreakdown } from '../types/booking';
import type { Concert, TicketTierId } from '../types/concert';
import { cn } from '../utils/cn';
import { formatMoney } from '../utils/currency';
import { formatEventDate, formatEventTime } from '../utils/date';
import { TIER_META } from '../utils/ticket';
import { CountdownTimer } from './ui/CountdownTimer';

export interface SummaryItem {
  tierId: TicketTierId;
  tierName: string;
  qty: number;
  unitPriceCents: number;
  lineTotalCents: number;
}

interface BookingSummaryProps {
  concert: Concert;
  items: SummaryItem[];
  pricing?: PriceBreakdown | null;
  mode?: 'selection' | 'checkout';
  expiresAt?: string | null;
  onExpire?: () => void;
  /** Renders the countdown in its closed state (expired or released). */
  holdClosed?: boolean;
  closedLabel?: string;
  onContinue?: () => void;
  continuing?: boolean;
  continueDisabled?: boolean;
  errorMessage?: string | null;
  onModify?: () => void;
  onCancel?: () => void;
  secondaryBusy?: boolean;
  /** Narrow sidebar layout used beside the 3D arena. */
  compact?: boolean;
}

function derivePricing(items: SummaryItem[], currency: string): PriceBreakdown {
  const subtotalCents = items.reduce((total, item) => total + item.lineTotalCents, 0);
  return {
    subtotalCents,
    bookingFeeCents: 0,
    taxCents: 0,
    totalCents: subtotalCents,
    currency,
    taxIncluded: true,
  };
}

export function BookingSummary({
  concert,
  items,
  pricing,
  mode = 'selection',
  expiresAt,
  onExpire,
  holdClosed = false,
  closedLabel = 'Reservation expired',
  onContinue,
  continuing = false,
  continueDisabled = false,
  errorMessage,
  onModify,
  onCancel,
  secondaryBusy = false,
  compact = false,
}: BookingSummaryProps) {
  const selectedItems = items.filter((item) => item.qty > 0);
  const ticketCount = selectedItems.reduce((total, item) => total + item.qty, 0);
  const currency = pricing?.currency ?? concert.currency;
  const totals = pricing ?? derivePricing(selectedItems, currency);
  const isEmpty = ticketCount === 0;

  return (
    <aside
      className="flex h-full min-h-0 flex-col bg-surface"
      aria-label="Booking summary"
      data-testid="booking-summary"
    >
      <div className="px-6 pb-3.5 pt-4 xl:px-7">
        <div className="flex items-center justify-between gap-4">
          <p className="eyebrow eyebrow--plain text-[10px]">
            {mode === 'checkout' ? 'Your reservation' : 'Step 02 · Review'}
          </p>
          <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-2">
            {ticketCount} {ticketCount === 1 ? 'ticket' : 'tickets'}
          </span>
        </div>
        <div className="mt-1.5 flex items-end justify-between gap-4">
          <h2 className={cn('font-display text-[27px] font-medium leading-none text-cream', compact && 'whitespace-nowrap')}>
            {mode === 'checkout' ? 'Booking Summary' : 'Your Evening'}
          </h2>
          {compact ? null : (
            <div className="flex min-w-0 items-center gap-2.5">
              <img
                src={concert.image}
                alt=""
                className="h-9 w-9 shrink-0 border border-line object-cover"
                loading="lazy"
              />
              <div className="min-w-0 leading-tight">
                <p className="truncate text-[11.5px] font-semibold text-cream">{concert.title}</p>
                <p className="truncate text-[10px] text-muted">{concert.artist}</p>
              </div>
            </div>
          )}
        </div>
        <p className="mt-2 truncate text-[11px] text-muted">
          {formatEventDate(concert.startsAt)} · {formatEventTime(concert.startsAt)}
          {compact ? '' : ` · ${concert.venue.name}`}
        </p>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 xl:px-7">
        {isEmpty ? (
          <div className="flex h-full min-h-[92px] flex-col items-center justify-center border border-dashed border-line-strong px-5 py-5 text-center">
            <span className="font-display text-[19px] italic leading-tight text-[rgba(245,240,232,0.72)]">
              Your evening starts here.
            </span>
            <p className="mt-1.5 max-w-[32ch] text-[11.5px] leading-relaxed text-muted">
              Add a tier to see your subtotal and total update instantly.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-[rgba(245,240,232,0.07)]" aria-label="Selected tickets">
            <AnimatePresence initial={false}>
              {selectedItems.map((item) => {
                const accent = TIER_META[item.tierId].accent;
                return (
                  <motion.li
                    key={item.tierId}
                    layout="position"
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, x: 12 }}
                    transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                    className="flex items-center justify-between gap-4 py-2.5"
                    data-testid={`summary-item-${item.tierId}`}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className="flex h-7 w-7 shrink-0 items-center justify-center border font-mark text-[9px] font-semibold"
                        style={{
                          color: accent,
                          borderColor: `${accent}55`,
                          backgroundColor: TIER_META[item.tierId].accentMuted,
                        }}
                        aria-hidden="true"
                      >
                        {TIER_META[item.tierId].roman}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-[12.5px] font-semibold text-cream">{item.tierName}</p>
                        <p className="mt-0.5 text-[11px] tabular-nums text-muted">
                          {item.qty} × {formatMoney(item.unitPriceCents, currency)}
                        </p>
                      </div>
                    </div>
                    <motion.span
                      key={item.lineTotalCents}
                      initial={{ opacity: 0.35, y: 3 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.18 }}
                      className="shrink-0 font-mono text-[13px] font-medium tabular-nums text-cream"
                    >
                      {formatMoney(item.lineTotalCents, currency)}
                    </motion.span>
                  </motion.li>
                );
              })}
            </AnimatePresence>
          </ul>
        )}
      </div>

      <div className="border-t border-line px-6 pb-5 pt-3.5 xl:px-7">
        {mode === 'checkout' && expiresAt ? (
          <CountdownTimer
            expiresAt={expiresAt}
            onExpire={onExpire}
            forceExpired={holdClosed}
            expiredLabel={closedLabel}
            className="mb-3.5"
          />
        ) : null}

        <dl className="space-y-1.5 text-[12px]">
          <div className="flex items-center justify-between gap-4">
            <dt className="text-muted">Subtotal</dt>
            <dd className="font-mono tabular-nums text-[rgba(245,240,232,0.86)]" data-testid="summary-subtotal">
              {formatMoney(totals.subtotalCents, currency)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4">
            <dt className="text-muted">Booking fee</dt>
            <dd className="text-[rgba(245,240,232,0.7)]">
              {totals.bookingFeeCents === 0 ? 'Included' : formatMoney(totals.bookingFeeCents, currency)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4">
            <dt className="text-muted">Taxes</dt>
            <dd className="text-[rgba(245,240,232,0.7)]">
              {totals.taxCents === 0 && totals.taxIncluded ? 'Included' : formatMoney(totals.taxCents, currency)}
            </dd>
          </div>
        </dl>

        <div className="mt-3 flex items-end justify-between gap-4 border-t border-line pt-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-gold">Total</p>
            <p className="mt-0.5 text-[10.5px] text-muted-2">
              {ticketCount > 0 ? `Inclusive of ${ticketCount} ${ticketCount === 1 ? 'ticket' : 'tickets'}` : 'No tickets selected'}
            </p>
          </div>
          <div className="text-right">
            <motion.span
              key={totals.totalCents}
              initial={{ opacity: 0.35, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
              className="inline-block font-display text-[36px] font-medium leading-none tabular-nums text-cream"
              data-testid="summary-total"
              aria-live="polite"
              aria-atomic="true"
            >
              {formatMoney(totals.totalCents, currency)}
            </motion.span>
            <span className="ml-2 text-[9px] font-bold uppercase tracking-[0.16em] text-muted-2">{currency}</span>
          </div>
        </div>

        {errorMessage ? (
          <div
            role="alert"
            className="mt-3.5 flex items-start gap-2.5 border border-[rgba(221,146,122,0.36)] bg-[rgba(221,146,122,0.08)] px-3.5 py-2.5 text-[11.5px] leading-relaxed text-[#efb5a3]"
            data-testid="summary-error"
          >
            <CircleAlert size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
            <p>{errorMessage}</p>
          </div>
        ) : null}

        {mode === 'selection' ? (
          <div className="mt-4">
            <button
              type="button"
              className={cn(
                'btn btn-primary btn-block',
                compact ? 'gap-2 px-2.5 text-[10px] tracking-[0.09em]' : 'px-4 text-[10.5px] tracking-[0.14em]',
              )}
              onClick={onContinue}
              disabled={isEmpty || continuing || continueDisabled}
              data-testid="continue-to-checkout"
            >
              {continuing ? (
                <>
                  <span
                    className="h-4 w-4 animate-spin rounded-full border-2 border-[rgba(26,21,14,0.25)] border-t-[#1a150e]"
                    aria-hidden="true"
                  />
                  Holding your seats…
                </>
              ) : (
                <>
                  Continue to Checkout
                  <ArrowRight size={15} className="icon-shift" aria-hidden="true" />
                </>
              )}
            </button>
            <p className="mt-2.5 flex items-center justify-center gap-1.5 text-center text-[10px] leading-relaxed text-muted-2">
              <Lock size={11} className="shrink-0" aria-hidden="true" />
              {compact
                ? 'Seats are held while you pay. No charge yet.'
                : 'A temporary hold secures your seats while you pay. No charge yet.'}
            </p>
          </div>
        ) : (
          <div className="mt-4 flex items-center gap-2.5">
            <button
              type="button"
              className="btn btn-surface btn-sm flex-1"
              onClick={onModify}
              disabled={secondaryBusy}
              data-testid="modify-selection"
            >
              <ArrowLeft size={14} aria-hidden="true" />
              Modify selection
            </button>
            <button
              type="button"
              className={cn(
                'btn btn-sm flex-1 border border-line-strong bg-transparent text-muted hover:border-[rgba(221,146,122,0.45)] hover:text-[#efb5a3]',
              )}
              onClick={onCancel}
              disabled={secondaryBusy}
              data-testid="cancel-reservation"
            >
              <Trash2 size={14} aria-hidden="true" />
              Cancel reservation
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
