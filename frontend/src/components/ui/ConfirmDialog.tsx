import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'gold' | 'danger';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Keep reservation',
  tone = 'gold',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    previouslyFocused.current = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusTimer = window.setTimeout(() => cancelRef.current?.focus(), 60);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault();
        onCancel();
        return;
      }
      if (event.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = dialog.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input, select');
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previouslyFocused.current?.focus?.();
    };
  }, [open, busy, onCancel]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open ? (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-6">
          <motion.div
            className="absolute inset-0 bg-[rgba(6,5,4,0.78)] backdrop-blur-[3px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            onClick={() => {
              if (!busy) onCancel();
            }}
          />
          <motion.div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={descriptionId}
            className="relative w-full max-w-[520px] border border-line-strong bg-surface px-8 pb-8 pt-9 shadow-[0_30px_100px_rgba(0,0,0,0.6)]"
            initial={{ opacity: 0, y: 18, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
          >
            <button
              type="button"
              onClick={onCancel}
              disabled={busy}
              className="absolute right-5 top-5 flex h-8 w-8 items-center justify-center text-muted transition-colors hover:text-cream disabled:opacity-40"
              aria-label="Close dialog"
            >
              <X size={17} aria-hidden="true" />
            </button>
            <div className="absolute left-8 top-0 h-[2px] w-14 bg-gold" aria-hidden="true" />
            <p className="eyebrow eyebrow--plain text-[10px]">Before you go</p>
            <h2 id={titleId} className="mt-3 font-display text-[34px] leading-[1.08] text-cream">
              {title}
            </h2>
            <p id={descriptionId} className="mt-3 text-[14px] leading-relaxed text-muted">
              {description}
            </p>
            <div className="mt-8 flex items-center justify-end gap-3">
              <button
                ref={cancelRef}
                type="button"
                className="btn btn-surface btn-sm whitespace-nowrap px-5"
                onClick={onCancel}
                disabled={busy}
              >
                {cancelLabel}
              </button>
              <button
                type="button"
                className={
                  tone === 'danger'
                    ? 'btn btn-sm whitespace-nowrap border border-[rgba(221,146,122,0.5)] bg-[rgba(221,146,122,0.14)] px-5 text-[#f0b8a7] hover:bg-[rgba(221,146,122,0.22)]'
                    : 'btn btn-primary btn-sm whitespace-nowrap px-5'
                }
                onClick={onConfirm}
                disabled={busy}
              >
                {busy ? (
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border border-current/30 border-t-current" />
                ) : null}
                {busy ? 'Working…' : confirmLabel}
              </button>
            </div>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
