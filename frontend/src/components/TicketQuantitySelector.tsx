import { motion } from 'framer-motion';
import { Minus, Plus } from 'lucide-react';
import { cn } from '../utils/cn';

interface TicketQuantitySelectorProps {
  value: number;
  max: number;
  min?: number;
  disabled?: boolean;
  size?: 'sm' | 'md';
  tierName: string;
  testId?: string;
  onChange: (quantity: number) => void;
}

export function TicketQuantitySelector({
  value,
  max,
  min = 0,
  disabled = false,
  size = 'md',
  tierName,
  testId,
  onChange,
}: TicketQuantitySelectorProps) {
  const canDecrease = !disabled && value > min;
  const canIncrease = !disabled && value < max;
  const buttonSize = size === 'sm' ? 'h-9 w-9' : 'h-10 w-10';
  const displayWidth = size === 'sm' ? 'w-9' : 'w-11';

  return (
    <div
      className={cn(
        'inline-flex items-center border border-line-strong bg-[#13110e] transition-colors',
        disabled && 'opacity-50',
      )}
      onClick={(event) => event.stopPropagation()}
      role="group"
      aria-label={`${tierName} quantity`}
    >
      <button
        type="button"
        className={cn(
          'flex items-center justify-center text-[rgba(245,240,232,0.82)] transition-colors hover:bg-[rgba(214,173,101,0.1)] hover:text-gold disabled:cursor-not-allowed disabled:text-muted-2 disabled:hover:bg-transparent disabled:hover:text-muted-2',
          buttonSize,
        )}
        onClick={() => onChange(Math.max(min, value - 1))}
        disabled={!canDecrease}
        aria-label={`Decrease ${tierName} quantity`}
        data-testid={testId ? `${testId}-decrement` : undefined}
      >
        <Minus size={14} strokeWidth={2} aria-hidden="true" />
      </button>

      <span
        className={cn(
          'relative flex h-10 items-center justify-center overflow-hidden border-x border-line font-mono text-[14px] font-semibold tabular-nums text-cream',
          displayWidth,
        )}
        aria-live="polite"
        aria-atomic="true"
        data-testid={testId ? `${testId}-quantity` : undefined}
        data-quantity={value}
      >
        <span className="sr-only">{tierName} quantity: </span>
        <motion.span
          key={value}
          initial={{ opacity: 0.35, y: 5 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.16, ease: 'easeOut' }}
        >
          {value}
        </motion.span>
      </span>

      <button
        type="button"
        className={cn(
          'flex items-center justify-center text-[rgba(245,240,232,0.82)] transition-colors hover:bg-[rgba(214,173,101,0.1)] hover:text-gold disabled:cursor-not-allowed disabled:text-muted-2 disabled:hover:bg-transparent disabled:hover:text-muted-2',
          buttonSize,
        )}
        onClick={() => onChange(Math.min(max, value + 1))}
        disabled={!canIncrease}
        aria-label={`Increase ${tierName} quantity`}
        data-testid={testId ? `${testId}-increment` : undefined}
      >
        <Plus size={14} strokeWidth={2} aria-hidden="true" />
      </button>
    </div>
  );
}
