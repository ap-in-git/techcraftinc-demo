/**
 * Formats integer minor units (cents) with Intl.NumberFormat.
 * Whole amounts render without decimals ($100); fractional amounts keep two ($100.50).
 */
export function formatMoney(
  cents: number,
  currency = 'USD',
  options: { showCode?: boolean; locale?: string } = {},
): string {
  const amount = cents / 100;
  const fractionDigits = Number.isInteger(amount) ? 0 : 2;

  const formatted = new Intl.NumberFormat(options.locale, {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(amount);

  return options.showCode ? `${formatted} ${currency}` : formatted;
}

export function formatMoneyExact(cents: number, currency = 'USD', locale?: string): string {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

export function getCurrencySymbol(currency = 'USD', locale?: string): string {
  const parts = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
  }).formatToParts(0);
  return parts.find((part) => part.type === 'currency')?.value ?? currency;
}
