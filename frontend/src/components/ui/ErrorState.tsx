import { CircleAlert, RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';

interface ErrorStateProps {
  title?: string;
  message?: string;
  code?: string;
  onRetry?: () => void;
  retryLabel?: string;
  action?: ReactNode;
  variant?: 'page' | 'panel' | 'inline';
  className?: string;
}

export function ErrorState({
  title = 'Something interrupted the performance',
  message = 'We could not load this right now. Please try again in a moment.',
  code,
  onRetry,
  retryLabel = 'Try again',
  action,
  variant = 'panel',
  className,
}: ErrorStateProps) {
  const isPage = variant === 'page';
  const isInline = variant === 'inline';

  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center justify-center text-center',
        isPage && 'min-h-[70vh] px-6 py-20',
        variant === 'panel' && 'surface-card px-8 py-14',
        isInline && 'rounded-[2px] border border-[rgba(221,146,122,0.3)] bg-[rgba(221,146,122,0.07)] px-5 py-4',
        className,
      )}
    >
      <div
        className={cn(
          'flex items-center justify-center rounded-full border border-[rgba(221,146,122,0.32)] bg-[rgba(221,146,122,0.08)] text-danger',
          isInline ? 'h-8 w-8 shrink-0' : 'h-14 w-14',
        )}
      >
        <CircleAlert size={isInline ? 15 : 22} strokeWidth={1.6} aria-hidden="true" />
      </div>

      <div className={cn(isInline && 'mt-3')}>
        <h2
          className={cn(
            'font-display text-cream',
            isInline ? 'mt-3 text-[19px] leading-snug' : 'mt-5 text-[30px] leading-tight',
            isPage && 'text-[38px]',
          )}
        >
          {title}
        </h2>
        <p className={cn('mx-auto mt-2 max-w-[46ch] text-muted', isInline ? 'text-[13px]' : 'text-[14.5px]')}>
          {message}
        </p>
        {code ? (
          <p className="mt-3 font-mono text-[10.5px] uppercase tracking-[0.18em] text-muted-2">
            Error code · {code}
          </p>
        ) : null}
        {onRetry || action ? (
          <div className={cn('flex flex-wrap items-center justify-center gap-3', isInline ? 'mt-4' : 'mt-7')}>
            {onRetry ? (
              <button type="button" className="btn btn-surface btn-sm" onClick={onRetry}>
                <RefreshCw size={14} aria-hidden="true" />
                {retryLabel}
              </button>
            ) : null}
            {action}
          </div>
        ) : null}
      </div>
    </div>
  );
}
