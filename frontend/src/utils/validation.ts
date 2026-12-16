import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';
import type { CheckoutErrors, CheckoutFormValues } from '../types/checkout';
import { findCountry } from './countries';

export function digitsOnly(value: string): string {
  return value.replace(/\D/g, '');
}

export function formatCardNumber(value: string): string {
  const digits = digitsOnly(value).slice(0, 19);
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ').trim();
}

export function formatExpiry(value: string): string {
  const digits = digitsOnly(value).slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}/${digits.slice(2)}`;
}

export function passesLuhn(cardNumber: string): boolean {
  const digits = digitsOnly(cardNumber);
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = Number(digits[i]);
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

export function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim());
}

export function validateExpiry(value: string, now = new Date()): string | null {
  const match = /^(\d{2})\/(\d{2})$/.exec(value.trim());
  if (!match) return 'Enter expiry as MM/YY.';
  const month = Number(match[1]);
  const year = 2000 + Number(match[2]);
  if (month < 1 || month > 12) return 'Enter a valid expiry month.';
  // A card is valid through the last day of its expiry month.
  const expiresAt = new Date(year, month, 1).getTime();
  if (expiresAt <= now.getTime()) return 'This card has expired.';
  if (year > now.getFullYear() + 25) return 'Enter a valid expiry year.';
  return null;
}

export function validatePhoneNumber(phoneNumber: string, phoneCountry: string): string | null {
  const trimmed = phoneNumber.trim();
  if (!trimmed) return 'Enter your phone number.';

  try {
    const parsed = parsePhoneNumberFromString(trimmed, phoneCountry as CountryCode);
    if (!parsed || !parsed.isValid()) {
      return 'Enter a valid phone number for the selected country code.';
    }
    return null;
  } catch {
    return 'Enter a valid phone number for the selected country code.';
  }
}

export function normalizePhone(
  phoneNumber: string,
  phoneCountry: string,
): { e164: string; national: string } {
  try {
    const parsed = parsePhoneNumberFromString(phoneNumber.trim(), phoneCountry as CountryCode);
    if (parsed) {
      return { e164: parsed.number, national: String(parsed.nationalNumber) };
    }
  } catch {
    // fall through to a conservative fallback
  }
  const digits = digitsOnly(phoneNumber);
  return { e164: digits ? `+${digits}` : '', national: digits };
}

export function validateCheckout(values: CheckoutFormValues): CheckoutErrors {
  const errors: CheckoutErrors = {};

  if (!values.fullName.trim()) errors.fullName = 'Enter your full name.';
  else if (values.fullName.trim().length < 2) errors.fullName = 'Name must be at least 2 characters.';

  if (!values.email.trim()) errors.email = 'Enter your email address.';
  else if (!isValidEmail(values.email)) errors.email = 'Enter a valid email address, like name@example.com.';

  if (!values.countryCode) errors.countryCode = 'Select your country of residence.';
  else if (!findCountry(values.countryCode)) errors.countryCode = 'Select a valid country.';

  if (!values.paymentMethod) {
    errors.paymentMethod = 'Choose a payment method.';
  }

  return errors;
}

/** Validates every field, including the card form when Card is selected. */
export function validateAllCheckoutFields(values: CheckoutFormValues): CheckoutErrors {
  const errors = validateCheckout(values);

  if (!values.phoneCountry) {
    errors.phoneCountry = 'Select a country code.';
  }
  const phoneError = validatePhoneNumber(values.phoneNumber, values.phoneCountry || 'US');
  if (phoneError) errors.phoneNumber = phoneError;

  if (values.paymentMethod === 'card') {
    if (!values.cardholderName.trim()) errors.cardholderName = 'Enter the name on your card.';
    else if (values.cardholderName.trim().length < 2) errors.cardholderName = 'Enter the full name on your card.';

    if (!values.cardNumber.trim()) errors.cardNumber = 'Enter your card number.';
    else if (!passesLuhn(values.cardNumber)) errors.cardNumber = 'Enter a valid card number.';

    const expiryError = validateExpiry(values.cardExpiry);
    if (expiryError) errors.cardExpiry = expiryError;

    const cvc = digitsOnly(values.cardCvc);
    if (!cvc) errors.cardCvc = 'Enter the security code.';
    else if (cvc.length < 3 || cvc.length > 4) errors.cardCvc = 'CVC must be 3 or 4 digits.';
  }

  return errors;
}

/**
 * Token sent to the payment integration point.
 * Demo card 4000 0000 0000 0002 always simulates a decline.
 */
export function getPaymentToken(values: CheckoutFormValues): string {
  if (values.paymentMethod !== 'card') return 'sim_ok';
  const digits = digitsOnly(values.cardNumber);
  return digits === '4000000000000002' ? 'fail' : 'sim_ok';
}
