import { describe, expect, it } from 'vitest';
import type { CheckoutFormValues } from '../types/checkout';
import { formatMoney } from '../utils/currency';
import { formatCountdown } from '../utils/date';
import { generateQrMatrix } from '../utils/qr';
import { getMaxSelectable, getConcertAvailability } from '../utils/ticket';
import type { TicketTier } from '../types/concert';
import {
  digitsOnly,
  formatCardNumber,
  formatExpiry,
  getPaymentToken,
  passesLuhn,
  validateAllCheckoutFields,
  validateCheckout,
  validateExpiry,
  validatePhoneNumber,
} from '../utils/validation';

const validValues: CheckoutFormValues = {
  fullName: 'Ava Chen',
  email: 'ava.chen@example.com',
  countryCode: 'US',
  phoneCountry: 'US',
  phoneNumber: '2025550123',
  paymentMethod: 'card',
  cardNumber: '4242 4242 4242 4242',
  cardExpiry: '12/29',
  cardCvc: '123',
  cardholderName: 'Ava Chen',
};

describe('currency and dates', () => {
  it('formats whole USD amounts without decimals and fractional amounts with two', () => {
    expect(formatMoney(10_000, 'USD')).toBe('$100');
    expect(formatMoney(5_000, 'USD')).toBe('$50');
    expect(formatMoney(1_000, 'USD')).toBe('$10');
    expect(formatMoney(28_050, 'USD')).toBe('$280.50');
    expect(formatMoney(50, 'USD')).toBe('$0.50');
  });

  it('formats countdowns as MM:SS', () => {
    expect(formatCountdown(600)).toBe('10:00');
    expect(formatCountdown(59)).toBe('00:59');
    expect(formatCountdown(-3)).toBe('00:00');
  });
});

describe('card and payment validation', () => {
  it('formats card numbers and expiry input', () => {
    expect(formatCardNumber('4242424242424242')).toBe('4242 4242 4242 4242');
    expect(formatCardNumber('4000-0000-0000-0002')).toBe('4000 0000 0000 0002');
    expect(formatExpiry('1229')).toBe('12/29');
    expect(digitsOnly('12/29')).toBe('1229');
  });

  it('runs the Luhn check', () => {
    expect(passesLuhn('4242 4242 4242 4242')).toBe(true);
    expect(passesLuhn('4000 0000 0000 0002')).toBe(true);
    expect(passesLuhn('4242 4242 4242 4241')).toBe(false);
    expect(passesLuhn('1234')).toBe(false);
  });

  it('rejects expired, malformed or invalid-month expiry dates', () => {
    const now = new Date(2026, 11, 15);
    expect(validateExpiry('12/29', now)).toBeNull();
    expect(validateExpiry('12/26', now)).toBeNull(); // valid through the end of Dec 2026
    expect(validateExpiry('11/26', now)).toMatch(/expired/i);
    expect(validateExpiry('13/29', now)).toMatch(/month/i);
    expect(validateExpiry('1/29', now)).toMatch(/MM\/YY/);
    expect(validateExpiry('', now)).toMatch(/MM\/YY/);
  });

  it('maps the demo decline card to a failure token and others to success', () => {
    expect(getPaymentToken(validValues)).toBe('sim_ok');
    expect(getPaymentToken({ ...validValues, cardNumber: '4000 0000 0000 0002' })).toBe('fail');
    expect(getPaymentToken({ ...validValues, paymentMethod: 'paypal', cardNumber: '4000 0000 0000 0002' })).toBe('sim_ok');
  });
});

describe('checkout form validation', () => {
  it('accepts fully valid checkout details', () => {
    expect(validateAllCheckoutFields(validValues)).toEqual({});
  });

  it('reports field-level errors for required contact fields', () => {
    const errors = validateCheckout({
      ...validValues,
      fullName: '',
      email: 'not-an-email',
      countryCode: '',
    });
    expect(errors.fullName).toMatch(/full name/i);
    expect(errors.email).toMatch(/valid email/i);
    expect(errors.countryCode).toMatch(/country/i);
  });

  it('validates card fields only when Card is selected', () => {
    const cardErrors = validateAllCheckoutFields({
      ...validValues,
      cardNumber: '',
      cardExpiry: '',
      cardCvc: '12',
      cardholderName: '',
    });
    expect(cardErrors.cardNumber).toBeDefined();
    expect(cardErrors.cardExpiry).toBeDefined();
    expect(cardErrors.cardCvc).toMatch(/3 or 4/i);
    expect(cardErrors.cardholderName).toBeDefined();

    const walletErrors = validateAllCheckoutFields({
      ...validValues,
      paymentMethod: 'paypal',
      cardNumber: '',
      cardExpiry: '',
      cardCvc: '',
      cardholderName: '',
    });
    expect(walletErrors).toEqual({});
  });

  it('validates international phone numbers against the selected country', () => {
    expect(validatePhoneNumber('2025550123', 'US')).toBeNull();
    expect(validatePhoneNumber('9876543210', 'IN')).toBeNull();
    expect(validatePhoneNumber('123', 'US')).toMatch(/valid phone/i);
    expect(validatePhoneNumber('', 'US')).toMatch(/enter your phone/i);
  });

  it('rejects a invalid email and accepts common formats', () => {
    expect(validateAllCheckoutFields({ ...validValues, email: 'ava@example.co.uk' }).email).toBeUndefined();
    expect(validateAllCheckoutFields({ ...validValues, email: 'ava@example' }).email).toBeDefined();
    expect(validateAllCheckoutFields({ ...validValues, email: 'ava chen@example.com' }).email).toBeDefined();
  });
});

describe('ticket helpers', () => {
  const baseTier: TicketTier = {
    id: 'front-row',
    code: 'FRONT_ROW',
    name: 'Front Row',
    priceCents: 5_000,
    price: 50,
    currency: 'USD',
    description: 'desc',
    perks: [],
    availableQuantity: 80,
    status: 'available',
    maxPerOrder: 6,
    sortOrder: 2,
  };

  it('caps selectable quantity by both backend availability and per-order limit', () => {
    expect(getMaxSelectable(baseTier)).toBe(6);
    expect(getMaxSelectable({ ...baseTier, availableQuantity: 3 })).toBe(3);
    expect(getMaxSelectable({ ...baseTier, availableQuantity: 0, status: 'sold_out' })).toBe(0);
    expect(getMaxSelectable({ ...baseTier, availableQuantity: null })).toBe(6);
  });

  it('summarises concert availability across tiers', () => {
    expect(
      getConcertAvailability([
        { ...baseTier, status: 'available' },
        { ...baseTier, id: 'ga', status: 'limited' },
      ]),
    ).toEqual({ label: 'Limited availability', tone: 'warning' });
    expect(
      getConcertAvailability([
        { ...baseTier, status: 'available' },
        { ...baseTier, id: 'ga', status: 'available' },
      ]),
    ).toEqual({ label: 'On sale now', tone: 'positive' });
    expect(getConcertAvailability([{ ...baseTier, status: 'sold_out', availableQuantity: 0 }])).toEqual({
      label: 'Sold out',
      tone: 'neutral',
    });
  });
});

describe('digital ticket QR placeholder', () => {
  it('is deterministic for the same seed and contains the three finder patterns', () => {
    const a = generateQrMatrix('booking-123', 25);
    const b = generateQrMatrix('booking-123', 25);
    expect(a).toEqual(b);
    expect(a).toHaveLength(25);
    // top-left finder corner and centre
    expect(a[0][0]).toBe(true);
    expect(a[3][3]).toBe(true);
    expect(a[0][6]).toBe(true);
    expect(a[1][1]).toBe(false); // white ring inside the finder square
    expect(a[6][6]).toBe(true); // outer border of the finder square
    // central emblem marker
    expect(a[12][12]).toBe(true);
    expect(generateQrMatrix('another-booking', 25)).not.toEqual(a);
  });
});
