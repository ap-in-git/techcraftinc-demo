import type { TicketTier } from '../types/concert';
import { cn } from '../utils/cn';
import { getAvailabilityDetail, getStatusLabel, getStatusTone } from '../utils/ticket';
import { StatusPill } from './ui/StatusPill';

interface TicketAvailabilityProps {
  tier: TicketTier;
  /** Hides the longer count caption and exposes it as a title instead. */
  compact?: boolean;
  className?: string;
  align?: 'start' | 'end';
}

export function TicketAvailability({ tier, compact = false, className, align = 'start' }: TicketAvailabilityProps) {
  const tone = getStatusTone(tier.status);
  const label = getStatusLabel(tier.status);
  const detail = getAvailabilityDetail(tier);

  if (compact) {
    return (
      <span className={cn('inline-flex', className)} title={detail}>
        <StatusPill tone={tone} dot={tier.status !== 'sold_out'}>
          {label}
        </StatusPill>
      </span>
    );
  }

  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-1.5',
        align === 'end' && 'justify-end',
        className,
      )}
    >
      <StatusPill tone={tone} dot={tier.status !== 'sold_out'}>
        {label}
      </StatusPill>
      <span className="text-[11.5px] text-muted">{detail}</span>
    </div>
  );
}
