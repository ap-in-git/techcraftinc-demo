import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';

export type StatusTone = 'positive' | 'warning' | 'neutral' | 'danger';

interface StatusPillProps {
  tone: StatusTone;
  children: ReactNode;
  className?: string;
  dot?: boolean;
  pulse?: boolean;
}

export function StatusPill({ tone, children, className, dot = true, pulse = false }: StatusPillProps) {
  return (
    <span className={cn('status-pill', `status-pill--${tone}`, className)}>
      {dot ? <span className={cn('status-dot', pulse && 'animate-pulse-soft')} aria-hidden="true" /> : null}
      {children}
    </span>
  );
}
