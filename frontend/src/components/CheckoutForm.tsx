import { CircleAlert, Globe2, Lock, Phone, ShieldCheck, UserRound } from 'lucide-react';
import { useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion';
import type { CheckoutErrors, CheckoutField, CheckoutFormValues, CheckoutSubmission } from '../types/checkout';
import { detectDefaultCountry, getCountryOptions } from '../utils/countries';
import { formatMoney } from '../utils/currency';
import { getPaymentToken, validateAllCheckoutFields } from '../utils/validation';
import { PaymentMethod } from './PaymentMethod';

interface CheckoutFormProps {
  currency: string;
  totalCents: number;
  initialName?: string;
  initialEmail?: string;
  submitting: boolean;
  holdExpired?: boolean;
  errorMessage?: string | null;
  onSubmit: (submission: CheckoutSubmission) => void | Promise<void>;
}

const FIELD_ORDER: CheckoutField[] = [
  'fullName',
  'email',
  'countryCode',
  'phoneNumber',
  'cardNumber',
  'cardholderName',
  'cardExpiry',
  'cardCvc',
];

const FIELD_IDS: Partial<Record<CheckoutField, string>> = {
  fullName: 'checkout-full-name',
  email: 'checkout-email',
  countryCode: 'checkout-country',
  phoneNumber: 'checkout-phone',
  cardNumber: 'checkout-card-number',
  cardholderName: 'checkout-card-name',
  cardExpiry: 'checkout-card-expiry',
  cardCvc: 'checkout-card-cvc',
};

function makeInitialValues(initialName: string, initialEmail: string): CheckoutFormValues {
  const countryCode = detectDefaultCountry();
  return {
    fullName: initialName,
    email: initialEmail,
    countryCode,
    phoneCountry: countryCode,
    phoneNumber: '',
    paymentMethod: 'card',
    cardNumber: '',
    cardExpiry: '',
    cardCvc: '',
    cardholderName: '',
  };
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="field-error" role="alert">
      <CircleAlert size={12} className="mt-[1px] shrink-0" aria-hidden="true" />
      {message}
    </p>
  );
}

function FormSection({
  step,
  title,
  description,
  children,
}: {
  step: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section className="border border-line bg-surface px-7 py-6 xl:px-8">
      <div className="flex items-start gap-4 border-b border-line pb-5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center border border-[rgba(214,173,101,0.4)] font-mark text-[11px] font-semibold text-gold">
          {step}
        </span>
        <div>
          <h2 className="font-display text-[28px] font-medium leading-none text-cream">{title}</h2>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">{description}</p>
        </div>
      </div>
      <div className="pt-5">{children}</div>
    </section>
  );
}

/**
 * Checkout form: contact details, country-aware phone validation, payment
 * method selection and field-level errors. All values stay mounted if payment
 * fails so the user can retry without re-entering anything.
 */
export function CheckoutForm({
  currency,
  totalCents,
  initialName = '',
  initialEmail = '',
  submitting,
  holdExpired = false,
  errorMessage,
  onSubmit,
}: CheckoutFormProps) {
  const reducedMotion = usePrefersReducedMotion();
  const [values, setValues] = useState<CheckoutFormValues>(() => makeInitialValues(initialName, initialEmail));
  const [touched, setTouched] = useState<Partial<Record<CheckoutField, boolean>>>({});
  const [errors, setErrors] = useState<CheckoutErrors>({});
  const formRef = useRef<HTMLFormElement>(null);
  const inFlightRef = useRef(false);

  const countryOptions = useMemo(() => getCountryOptions(), []);

  const errorFor = (field: CheckoutField) => (touched[field] ? errors[field] : undefined);

  const applyValues = (nextValues: CheckoutFormValues) => {
    setValues(nextValues);
    setErrors(validateAllCheckoutFields(nextValues));
  };

  const handleFieldChange = (field: CheckoutField, value: string) => {
    applyValues({ ...values, [field]: value });
  };

  const handleBlur = (field: CheckoutField) => {
    setTouched((previous) => (previous[field] ? previous : { ...previous, [field]: true }));
    setErrors(validateAllCheckoutFields(values));
  };

  const handleCountryChange = (code: string) => {
    const nextValues: CheckoutFormValues = {
      ...values,
      countryCode: code,
      phoneCountry: code,
    };
    applyValues(nextValues);
    if (touched.phoneNumber) {
      setErrors(validateAllCheckoutFields(nextValues));
    }
  };

  const handlePhoneCountryChange = (code: string) => {
    const nextValues: CheckoutFormValues = { ...values, phoneCountry: code };
    applyValues(nextValues);
    setTouched((previous) => (previous.phoneNumber ? previous : { ...previous, phoneNumber: true }));
  };

  const handleFillDemoCard = (kind: 'success' | 'decline') => {
    const nextValues: CheckoutFormValues = {
      ...values,
      cardNumber: kind === 'success' ? '4242 4242 4242 4242' : '4000 0000 0000 0002',
      cardExpiry: '12/29',
      cardCvc: '123',
      cardholderName: values.cardholderName || values.fullName || initialName || '',
    };
    applyValues(nextValues);
    setTouched((previous) => ({
      ...previous,
      cardNumber: true,
      cardExpiry: true,
      cardCvc: true,
      cardholderName: true,
    }));
    // Clear card errors for the freshly populated demo values.
    setErrors((previous) => {
      const next = { ...previous };
      delete next.cardNumber;
      delete next.cardExpiry;
      delete next.cardCvc;
      delete next.cardholderName;
      return next;
    });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting || inFlightRef.current) return;

    const allErrors = validateAllCheckoutFields(values);
    setErrors(allErrors);
    setTouched({
      fullName: true,
      email: true,
      countryCode: true,
      phoneCountry: true,
      phoneNumber: true,
      paymentMethod: true,
      cardNumber: true,
      cardExpiry: true,
      cardCvc: true,
      cardholderName: true,
    });

    if (Object.keys(allErrors).length > 0) {
      const firstInvalid = FIELD_ORDER.find((field) => allErrors[field]);
      if (firstInvalid) {
        const element = document.getElementById(FIELD_IDS[firstInvalid] ?? '');
        element?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' });
        window.setTimeout(() => element?.focus({ preventScroll: true }), 80);
      }
      return;
    }

    inFlightRef.current = true;
    try {
      await onSubmit({ values, paymentToken: getPaymentToken(values) });
    } catch {
      // Booking errors are surfaced by the parent through `errorMessage`.
    } finally {
      inFlightRef.current = false;
    }
  };

  const phoneError = touched.phoneNumber ? errors.phoneNumber : undefined;
  const submitLabel = holdExpired ? 'Reserve again & pay' : 'Confirm & Pay';
  const totalLabel = formatMoney(totalCents, currency);

  return (
    <form ref={formRef} noValidate onSubmit={handleSubmit} aria-label="Checkout form">
      <fieldset disabled={submitting} className="m-0 min-w-0 space-y-5 border-0 p-0">
        <FormSection
          step="01"
          title="Contact details"
          description="Your tickets and receipt are sent to this email. Dates and times always follow your local timezone."
        >
          <div className="grid grid-cols-2 gap-x-5 gap-y-5">
            <div>
              <label htmlFor="checkout-full-name" className="field-label">
                Full name
              </label>
              <div className="relative">
                <input
                  id="checkout-full-name"
                  name="name"
                  className="field-input pl-10"
                  placeholder="Ava Chen"
                  autoComplete="name"
                  value={values.fullName}
                  onChange={(event) => handleFieldChange('fullName', event.target.value)}
                  onBlur={() => handleBlur('fullName')}
                  aria-invalid={Boolean(errorFor('fullName'))}
                  aria-describedby={errorFor('fullName') ? 'checkout-full-name-error' : undefined}
                />
                <UserRound size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-2" aria-hidden="true" />
              </div>
              <FieldError id="checkout-full-name-error" message={errorFor('fullName')} />
            </div>

            <div>
              <label htmlFor="checkout-email" className="field-label">
                Email address
              </label>
              <input
                id="checkout-email"
                name="email"
                type="email"
                className="field-input"
                placeholder="you@example.com"
                autoComplete="email"
                inputMode="email"
                spellCheck={false}
                value={values.email}
                onChange={(event) => handleFieldChange('email', event.target.value)}
                onBlur={() => handleBlur('email')}
                aria-invalid={Boolean(errorFor('email'))}
                aria-describedby={errorFor('email') ? 'checkout-email-error' : undefined}
              />
              <FieldError id="checkout-email-error" message={errorFor('email')} />
            </div>

            <div>
              <label htmlFor="checkout-country" className="field-label">
                Country of residence
              </label>
              <div className="relative">
                <select
                  id="checkout-country"
                  name="country"
                  className="field-input pl-10"
                  autoComplete="country"
                  value={values.countryCode}
                  onChange={(event) => handleCountryChange(event.target.value)}
                  onBlur={() => handleBlur('countryCode')}
                  aria-invalid={Boolean(errorFor('countryCode'))}
                  aria-describedby={errorFor('countryCode') ? 'checkout-country-error' : undefined}
                >
                  <option value="">Select your country</option>
                  {countryOptions.map((option) => (
                    <option key={option.code} value={option.code}>
                      {option.flag} {option.name} ({option.dialCode})
                    </option>
                  ))}
                </select>
                <Globe2 size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-2" aria-hidden="true" />
              </div>
              <FieldError id="checkout-country-error" message={errorFor('countryCode')} />
            </div>

            <div>
              <label htmlFor="checkout-phone" className="field-label">
                Phone number
              </label>
              <div className="flex gap-2.5">
                <select
                  id="checkout-phone-country"
                  name="phoneCountry"
                  aria-label="Country calling code"
                  className="field-input w-[124px] shrink-0 px-3 text-[12.5px]"
                  value={values.phoneCountry}
                  onChange={(event) => handlePhoneCountryChange(event.target.value)}
                  aria-invalid={Boolean(touched.phoneNumber && errors.phoneCountry)}
                >
                  {countryOptions.map((option) => (
                    <option key={option.code} value={option.code}>
                      {option.dialCode} · {option.code}
                    </option>
                  ))}
                </select>
                <div className="relative min-w-0 flex-1">
                  <input
                    id="checkout-phone"
                    name="tel"
                    type="tel"
                    className="field-input pl-10"
                    placeholder="202 555 0123"
                    autoComplete="tel-national"
                    inputMode="tel"
                    value={values.phoneNumber}
                    onChange={(event) => handleFieldChange('phoneNumber', event.target.value)}
                    onBlur={() => handleBlur('phoneNumber')}
                    aria-invalid={Boolean(phoneError)}
                    aria-describedby={phoneError ? 'checkout-phone-error' : 'checkout-phone-hint'}
                  />
                  <Phone size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-2" aria-hidden="true" />
                </div>
              </div>
              <FieldError id="checkout-phone-error" message={phoneError ?? errorFor('phoneCountry')} />
              {!phoneError && !errorFor('phoneCountry') ? (
                <p id="checkout-phone-hint" className="mt-1.5 text-[10.5px] text-muted-2">
                  We include your country code automatically ({values.phoneCountry} →{' '}
                  {countryOptions.find((option) => option.code === values.phoneCountry)?.dialCode ?? '—'}).
                </p>
              ) : null}
            </div>
          </div>
        </FormSection>

        <FormSection
          step="02"
          title="Payment"
          description="Choose how you would like to pay. This is a simulated checkout — no real payment provider is contacted."
        >
          <PaymentMethod
            method={values.paymentMethod}
            cardNumber={values.cardNumber}
            cardholderName={values.cardholderName}
            cardExpiry={values.cardExpiry}
            cardCvc={values.cardCvc}
            errors={errors}
            touched={touched}
            disabled={submitting}
            onMethodChange={(method) => handleFieldChange('paymentMethod', method)}
            onFieldChange={handleFieldChange}
            onFieldBlur={handleBlur}
            onFillDemoCard={handleFillDemoCard}
          />
        </FormSection>
      </fieldset>

      {/* Payment / hold errors keep the form and selection intact for a retry */}
      {errorMessage ? (
        <div
          role="alert"
          className="mt-5 flex items-start gap-3 border border-[rgba(221,146,122,0.4)] bg-[rgba(221,146,122,0.08)] px-5 py-4 text-[12.5px] leading-relaxed text-[#f0b6a4]"
          data-testid="checkout-error"
        >
          <CircleAlert size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-semibold text-[#f6c4b4]">We could not complete your booking</p>
            <p className="mt-1 text-[#e2a996]">{errorMessage}</p>
          </div>
        </div>
      ) : null}

      <button
        type="submit"
        className="btn btn-primary btn-lg btn-block mt-5"
        disabled={submitting}
        data-testid="confirm-booking"
      >
        {submitting ? (
          <>
            <span
              className="h-4 w-4 animate-spin rounded-full border-2 border-[rgba(26,21,14,0.25)] border-t-[#1a150e]"
              aria-hidden="true"
            />
            Processing payment…
          </>
        ) : (
          <>
            <Lock size={15} aria-hidden="true" />
            {submitLabel} · {totalLabel}
          </>
        )}
      </button>

      <div className="mt-4 flex items-start justify-center gap-2 text-center text-[10.5px] leading-relaxed text-muted-2">
        <ShieldCheck size={13} className="mt-0.5 shrink-0 text-gold/80" aria-hidden="true" />
        <p className="max-w-[64ch]">
          By confirming, you agree to the demo booking terms. Payment is simulated, your tickets are held while you
          complete this page, and the button locks while a request is in progress to prevent duplicate bookings.
        </p>
      </div>
    </form>
  );
}
