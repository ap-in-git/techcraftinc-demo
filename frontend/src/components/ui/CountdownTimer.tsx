import { Clock3 } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useCountdown } from '../../hooks/useCountdown';
import { cn } from '../../utils/cn';
import { formatCountdown, formatEventTime } from '../../utils/date';

interface CountdownTimerProps {
  expiresAt: string | null | undefined;
  onExpire?: () => void;
  variant?: 'card' | 'inline' | 'compact';
  className?: string;
  /** Forces the expired/released presentation (e.g. a declined payment released the hold). */
  forceExpired?: boolean;
  expiredLabel?: string;
  expiredDescription?: string;
}

/**
 * Displays the server-provided hold deadline. When it reaches zero the parent
 * is notified so it can re-check booking state with the backend.
 */
export function CountdownTimer({
  expiresAt,
  onExpire,
  variant = 'card',
  className,
  forceExpired = false,
  expiredLabel = 'Reservation expired',
  expiredDescription = 'Your selection was released.',
}: CountdownTimerProps) {
  const { secondsRemaining, isExpired, isUrgent } = useCountdown(expiresAt);
  const notifiedRef = useRef(false);
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;

  useEffect(() => {
    notifiedRef.current = false;
  }, [expiresAt]);

  useEffect(() => {
    if (isExpired && !notifiedRef.current) {
      notifiedRef.current = true;
      onExpireRef.current?.();
    }
  }, [isExpired]);

  if (secondsRemaining === null) return null;

  const showExpired = isExpired || forceExpired;
  const time = showExpired ? '00:00' : formatCountdown(secondsRemaining);
  const label = showExpired ? expiredLabel : variant === 'compact' ? 'Hold expires' : 'Tickets held for you';

  if (variant === 'inline' || variant === 'compact') {
    return (
      <div
        className={cn(
          'inline-flex items-center gap-2 text-[12px]',
          showExpired || isUrgent ? 'text-danger' : 'text-gold',
          className,
        )}
        role="timer"
        aria-live="off"
        aria-label={`${label}: ${time} remaining`}
      >
        <Clock3 size={13} aria-hidden="true" />
        <span className="font-semibold uppercase tracking-[0.14em]">{label}</span>
        <span className="font-mono text-[13px] font-semibold tabular-nums tracking-[0.04em]">{time}</span>
      </div>
    );
  }

  return (
    <div
      className={cn(
        'flex items-center justify-between gap-4 border px-4 py-3',
        showExpired || isUrgent
          ? 'border-[rgba(221,146,122,0.35)] bg-[rgba(221,146,122,0.07)]'
          : 'border-[rgba(214,173,101,0.26)] bg-[rgba(214,173,101,0.06)]',
        className,
      )}
      role="timer"
      aria-label={`${label}: ${time} remaining`}
    >
      <div className="flex items-center gap-3">
        <span
          className={cn(
            'flex h-8 w-8 items-center justify-center rounded-full border',
            showExpired || isUrgent
              ? 'border-[rgba(221,146,122,0.35)] text-danger'
              : 'border-[rgba(214,173,101,0.3)] text-gold',
          )}
        >
          <Clock3 size={14} aria-hidden="true" />
        </span>
        <div>
          <p
            className={cn(
              'text-[10px] font-bold uppercase tracking-[0.18em]',
              showExpired || isUrgent ? 'text-danger' : 'text-gold',
            )}
          >
            {label}
          </p>
          <p className="mt-0.5 text-[11.5px] text-muted">
            {showExpired
              ? expiredDescription
              : `Price held until ${formatEventTime(new Date(new Date(expiresAt ?? 0).getTime()))}`}
          </p>
        </div>
      </div>
      <span
        className={cn(
          'font-mono text-[24px] font-medium leading-none tabular-nums tracking-[0.02em]',
          showExpired || isUrgent ? 'text-danger' : 'text-cream',
        )}
      >
        {time}
      </span>
    </div>
  );
}
