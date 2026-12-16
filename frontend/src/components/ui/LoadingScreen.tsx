import { cn } from '../../utils/cn';

interface LoadingScreenProps {
  message?: string;
  variant?: 'page' | 'scene' | 'inline';
  className?: string;
}

function ArchMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 84 96"
      fill="none"
      aria-hidden="true"
      className={cn('text-gold', className)}
    >
      <path
        d="M8 88V44C8 22.5 23 6 42 6s34 16.5 34 38v44"
        stroke="currentColor"
        strokeWidth="1.4"
        opacity="0.35"
      />
      <path
        d="M20 88V46c0-13 10-24 22-24s22 11 22 24v42"
        stroke="currentColor"
        strokeWidth="1.6"
        opacity="0.65"
      />
      <path d="M32 88V52c0-6 4.5-11 10-11s10 5 10 11v36" stroke="currentColor" strokeWidth="1.8" />
      <path d="M4 88h76" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="42" cy="35" r="2.2" fill="currentColor" className="animate-pulse-soft" />
    </svg>
  );
}

export function LoadingScreen({ message = 'Opening the gates', variant = 'page', className }: LoadingScreenProps) {
  if (variant === 'scene') {
    return (
      <div
        className={cn(
          'scene-shell flex h-full w-full flex-col items-center justify-center gap-5',
          className,
        )}
        role="status"
        aria-live="polite"
      >
        <ArchMark className="h-16 w-14 animate-pulse-soft" />
        <div className="text-center">
          <p className="font-mark text-[11px] uppercase tracking-[0.3em] text-gold">{message}</p>
          <p className="mt-2 text-[11px] tracking-[0.08em] text-muted">Preparing the amphitheatre</p>
        </div>
        <div className="h-px w-44 overflow-hidden bg-[rgba(245,240,232,0.1)]">
          <div className="h-full w-1/2 animate-[shimmer_1.6s_ease-in-out_infinite] bg-gold" />
        </div>
      </div>
    );
  }

  if (variant === 'inline') {
    return (
      <div className={cn('flex items-center justify-center gap-3 py-10', className)} role="status">
        <span className="h-4 w-4 animate-spin rounded-full border border-[rgba(214,173,101,0.3)] border-t-gold" />
        <span className="text-[12px] uppercase tracking-[0.18em] text-muted">{message}</span>
      </div>
    );
  }

  return (
    <div
      className={cn(
        'bg-grain-radial flex min-h-screen flex-col items-center justify-center px-6',
        className,
      )}
      role="status"
      aria-live="polite"
    >
      <div className="relative flex flex-col items-center">
        <div className="absolute -inset-16 rounded-full bg-[radial-gradient(circle,rgba(214,173,101,0.13),transparent_65%)]" />
        <ArchMark className="relative h-28 w-24" />
        <p className="relative mt-8 font-mark text-[12px] uppercase tracking-[0.34em] text-gold">
          {message}
        </p>
        <p className="relative mt-3 text-[12px] text-muted">
          A night of legends is being prepared.
        </p>
        <div className="relative mt-8 h-px w-56 overflow-hidden bg-[rgba(245,240,232,0.1)]">
          <div className="h-full w-1/2 animate-[shimmer_1.6s_ease-in-out_infinite] bg-gold" />
        </div>
      </div>
    </div>
  );
}
