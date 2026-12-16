import { useEffect, useMemo, useState } from 'react';

export interface CountdownState {
  secondsRemaining: number | null;
  isExpired: boolean;
  isUrgent: boolean;
}

/**
 * Counts down to an ISO timestamp. The deadline itself comes from the booking
 * service; this hook only derives a display value from it.
 */
export function useCountdown(expiresAt: string | null | undefined): CountdownState {
  const targetMs = useMemo(() => {
    if (!expiresAt) return null;
    const parsed = new Date(expiresAt).getTime();
    return Number.isFinite(parsed) ? parsed : null;
  }, [expiresAt]);

  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (targetMs === null) return undefined;
    setNow(Date.now());

    const tick = () => setNow(Date.now());
    const interval = window.setInterval(tick, 500);
    const handleVisibility = () => tick();
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [targetMs]);

  if (targetMs === null) {
    return { secondsRemaining: null, isExpired: false, isUrgent: false };
  }

  const remainingMs = targetMs - now;
  const secondsRemaining = Math.max(0, Math.ceil(remainingMs / 1000));
  return {
    secondsRemaining,
    isExpired: remainingMs <= 0,
    isUrgent: remainingMs > 0 && remainingMs <= 60_000,
  };
}
