import { getCountries, getCountryCallingCode, type CountryCode } from 'libphonenumber-js';

export interface CountryOption {
  code: CountryCode;
  name: string;
  dialCode: string;
  flag: string;
}

let displayNames: Intl.DisplayNames | null = null;
try {
  displayNames = new Intl.DisplayNames(['en'], { type: 'region' });
} catch {
  displayNames = null;
}

function regionName(code: string): string {
  try {
    return displayNames?.of(code) ?? code;
  } catch {
    return code;
  }
}

export function countryCodeToFlag(code: string): string {
  return code
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .split('')
    .map((character) => String.fromCodePoint(127397 + character.charCodeAt(0)))
    .join('');
}

let cachedOptions: CountryOption[] | null = null;

/** All countries/territories known to the phone metadata, sorted by display name. */
export function getCountryOptions(): CountryOption[] {
  if (cachedOptions) return cachedOptions;
  cachedOptions = getCountries()
    .map((code) => {
      let dialCode = '';
      try {
        dialCode = `+${getCountryCallingCode(code)}`;
      } catch {
        dialCode = '';
      }
      return {
        code,
        name: regionName(code),
        dialCode,
        flag: countryCodeToFlag(code),
      };
    })
    .filter((option) => option.dialCode)
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));
  return cachedOptions;
}

export function findCountry(code: string | null | undefined): CountryOption | undefined {
  if (!code) return undefined;
  return getCountryOptions().find((option) => option.code === code);
}

export function getCountryName(code: string): string {
  return findCountry(code)?.name ?? code;
}

/** Best-effort guess from the browser locale; falls back to the United States. */
export function detectDefaultCountry(): CountryCode {
  try {
    const language = typeof navigator !== 'undefined' ? navigator.language : 'en-US';
    const region = new Intl.Locale(language).region;
    if (region && findCountry(region)) return region as CountryCode;
  } catch {
    // fall through
  }
  return 'US';
}

export function getDialCode(countryCode: string): string {
  try {
    return `+${getCountryCallingCode(countryCode as CountryCode)}`;
  } catch {
    return '';
  }
}
