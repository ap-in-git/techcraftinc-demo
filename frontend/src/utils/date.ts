/**
 * Date helpers. Timestamps are stored as UTC ISO strings; every audience-facing
 * date is formatted in the viewer's own timezone unless a timezone is passed
 * explicitly (used only for the secondary "venue time" line).
 */

function parseDate(value: string | number | Date): Date {
  return value instanceof Date ? value : new Date(value);
}

export function formatEventDate(value: string | number | Date, locale?: string): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(parseDate(value));
}

export function formatEventDateLong(value: string | number | Date, locale?: string): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(parseDate(value));
}

export function formatEventTime(value: string | number | Date, locale?: string): string {
  return new Intl.DateTimeFormat(locale, {
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(parseDate(value));
}

export function formatEventDateTime(value: string | number | Date, locale?: string): string {
  return `${formatEventDate(value, locale)} · ${formatEventTime(value, locale)}`;
}

export function formatInTimeZone(
  value: string | number | Date,
  timeZone: string,
  options: Intl.DateTimeFormatOptions = {},
  locale?: string,
): string {
  try {
    return new Intl.DateTimeFormat(locale, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone,
      timeZoneName: 'short',
      ...options,
    }).format(parseDate(value));
  } catch {
    return formatEventDateTime(value, locale);
  }
}

export function getDateBadge(value: string | number | Date, locale?: string): {
  weekday: string;
  day: string;
  month: string;
  year: string;
} {
  const date = parseDate(value);
  const parts = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).formatToParts(date);
  const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '';
  return {
    weekday: pick('weekday'),
    day: pick('day'),
    month: pick('month'),
    year: pick('year'),
  };
}

export function getLocalTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function getTimeZoneCity(timeZone: string): string {
  const city = timeZone.split('/').pop() ?? timeZone;
  return city.replace(/_/g, ' ');
}

export function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}
