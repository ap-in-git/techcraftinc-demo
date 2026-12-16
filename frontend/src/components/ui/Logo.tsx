import { cn } from '../../utils/cn';

interface LogoProps {
  className?: string;
  compact?: boolean;
}

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 44" fill="none" aria-hidden="true" className={cn('text-gold', className)}>
      <path d="M4 41V20C4 10.6 11.2 3 20 3s16 7.6 16 17v21" stroke="currentColor" strokeWidth="1.5" />
      <path d="M10 41V21.5C10 15 14.5 9.5 20 9.5s10 5.5 10 12V41" stroke="currentColor" strokeWidth="1.4" opacity="0.62" />
      <path d="M16 41V25c0-2.5 1.8-4.5 4-4.5s4 2 4 4.5v16" stroke="currentColor" strokeWidth="1.5" />
      <path d="M2 41h36" stroke="currentColor" strokeWidth="1.6" />
      <path d="M8 20h24M13 9.8h14" stroke="currentColor" strokeWidth="1.1" opacity="0.5" />
    </svg>
  );
}

export function Logo({ className, compact = false }: LogoProps) {
  return (
    <span className={cn('inline-flex items-center gap-3', className)}>
      <LogoMark className={compact ? 'h-8 w-7' : 'h-[38px] w-[34px]'} />
      <span className="flex flex-col leading-none">
        <span className="font-mark text-[17px] font-semibold tracking-[0.17em] text-cream">COLOSSEUM</span>
        <span className="mt-[5px] flex items-center gap-2 text-[8px] font-bold uppercase tracking-[0.42em] text-gold">
          <span className="h-px w-4 bg-gold/60" aria-hidden="true" />
          Live
          <span className="h-px flex-1 bg-gold/60" aria-hidden="true" />
        </span>
      </span>
    </span>
  );
}
