import { CreditCard, Info, Smartphone, Wallet } from 'lucide-react';
import type { PaymentMethodId } from '../types/booking';
import type { CheckoutErrors, CheckoutField } from '../types/checkout';
import { cn } from '../utils/cn';
import { digitsOnly, formatCardNumber, formatExpiry } from '../utils/validation';

interface PaymentMethodProps {
  method: PaymentMethodId;
  cardNumber: string;
  cardholderName: string;
  cardExpiry: string;
  cardCvc: string;
  errors: CheckoutErrors;
  touched: Partial<Record<CheckoutField, boolean>>;
  disabled?: boolean;
  onMethodChange: (method: PaymentMethodId) => void;
  onFieldChange: (field: CheckoutField, value: string) => void;
  onFieldBlur: (field: CheckoutField) => void;
  onFillDemoCard: (kind: 'success' | 'decline') => void;
}

const METHODS: { id: PaymentMethodId; label: string; hint: string; Icon: typeof CreditCard }[] = [
  { id: 'card', label: 'Credit / debit card', hint: 'Visa, Mastercard, Amex', Icon: CreditCard },
  { id: 'apple-pay', label: 'Apple Pay', hint: 'One-tap wallet', Icon: Smartphone },
  { id: 'paypal', label: 'PayPal', hint: 'Pay with balance', Icon: Wallet },
];

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="field-error" role="alert">
      <Info size={12} className="mt-[1px] shrink-0" aria-hidden="true" />
      {message}
    </p>
  );
}

/**
 * Payment provider integration point. Card entry is validated locally and
 * turned into a payment token the backend's payment simulator understands
 * (`sim_ok`, or `fail` for the decline test card); a real implementation
 * would mount the provider's hosted fields/element here instead.
 */
export function PaymentMethod({
  method,
  cardNumber,
  cardholderName,
  cardExpiry,
  cardCvc,
  errors,
  touched,
  disabled = false,
  onMethodChange,
  onFieldChange,
  onFieldBlur,
  onFillDemoCard,
}: PaymentMethodProps) {
  const showError = (field: CheckoutField) => (touched[field] ? errors[field] : undefined);

  return (
    <div>
      <div role="radiogroup" aria-label="Payment method" className="grid grid-cols-3 gap-3">
        {METHODS.map(({ id, label, hint, Icon }) => {
          const active = method === id;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => onMethodChange(id)}
              className={cn(
                'group flex items-center gap-3 border px-4 py-3.5 text-left transition-[border-color,background-color] duration-300 disabled:opacity-60',
                active
                  ? 'border-[rgba(214,173,101,0.8)] bg-[rgba(214,173,101,0.08)]'
                  : 'border-line-strong bg-[#14120f] hover:border-[rgba(214,173,101,0.4)]',
              )}
              data-testid={`payment-method-${id}`}
            >
              <span
                className={cn(
                  'flex h-9 w-9 shrink-0 items-center justify-center border transition-colors',
                  active
                    ? 'border-[rgba(214,173,101,0.5)] text-gold'
                    : 'border-line-strong text-muted group-hover:text-gold',
                )}
              >
                <Icon size={16} strokeWidth={1.6} aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className={cn('block truncate text-[12.5px] font-semibold', active ? 'text-cream' : 'text-[rgba(245,240,232,0.8)]')}>
                  {label}
                </span>
                <span className="mt-0.5 block truncate text-[10.5px] text-muted-2">{hint}</span>
              </span>
            </button>
          );
        })}
      </div>

      {method === 'card' ? (
        <div className="mt-5 border border-line bg-[#14120f] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.16em] text-gold">
              <CreditCard size={13} aria-hidden="true" />
              Card details
            </p>
            <div className="flex items-center gap-2 text-[10.5px] text-muted-2">
              <span className="rounded-full border border-line-strong px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.12em] text-muted">
                Demo mode
              </span>
              <button
                type="button"
                onClick={() => onFillDemoCard('success')}
                disabled={disabled}
                className="font-semibold text-gold underline-offset-4 transition-colors hover:text-gold-bright hover:underline disabled:opacity-50"
              >
                Fill test card
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => onFillDemoCard('decline')}
                disabled={disabled}
                className="font-semibold text-[#d9a08e] underline-offset-4 transition-colors hover:text-[#f1b8a6] hover:underline disabled:opacity-50"
              >
                Use decline card
              </button>
            </div>
          </div>

          <div className="mt-4 space-y-4">
            <div>
              <label htmlFor="checkout-card-number" className="field-label">
                Card number
              </label>
              <div className="relative">
                <input
                  id="checkout-card-number"
                  name="cc-number"
                  className="field-input pl-11 font-mono tracking-[0.06em]"
                  placeholder="4242 4242 4242 4242"
                  inputMode="numeric"
                  autoComplete="cc-number"
                  spellCheck={false}
                  maxLength={23}
                  value={cardNumber}
                  disabled={disabled}
                  onChange={(event) => onFieldChange('cardNumber', formatCardNumber(event.target.value))}
                  onBlur={() => onFieldBlur('cardNumber')}
                  aria-invalid={Boolean(showError('cardNumber'))}
                  aria-describedby={showError('cardNumber') ? 'checkout-card-number-error' : 'checkout-card-hint'}
                />
                <CreditCard
                  size={16}
                  className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted-2"
                  aria-hidden="true"
                />
              </div>
              <FieldError id="checkout-card-number-error" message={showError('cardNumber')} />
            </div>

            <div className="grid grid-cols-[1.55fr_0.85fr_0.7fr] gap-3">
              <div>
                <label htmlFor="checkout-card-name" className="field-label">
                  Name on card
                </label>
                <input
                  id="checkout-card-name"
                  name="cc-name"
                  className="field-input"
                  placeholder="Ava Chen"
                  autoComplete="cc-name"
                  value={cardholderName}
                  disabled={disabled}
                  onChange={(event) => onFieldChange('cardholderName', event.target.value)}
                  onBlur={() => onFieldBlur('cardholderName')}
                  aria-invalid={Boolean(showError('cardholderName'))}
                  aria-describedby={showError('cardholderName') ? 'checkout-card-name-error' : undefined}
                />
                <FieldError id="checkout-card-name-error" message={showError('cardholderName')} />
              </div>
              <div>
                <label htmlFor="checkout-card-expiry" className="field-label">
                  Expiry
                </label>
                <input
                  id="checkout-card-expiry"
                  name="cc-exp"
                  className="field-input font-mono tracking-[0.05em]"
                  placeholder="MM/YY"
                  inputMode="numeric"
                  autoComplete="cc-exp"
                  maxLength={5}
                  value={cardExpiry}
                  disabled={disabled}
                  onChange={(event) => onFieldChange('cardExpiry', formatExpiry(event.target.value))}
                  onBlur={() => onFieldBlur('cardExpiry')}
                  aria-invalid={Boolean(showError('cardExpiry'))}
                  aria-describedby={showError('cardExpiry') ? 'checkout-card-expiry-error' : undefined}
                />
                <FieldError id="checkout-card-expiry-error" message={showError('cardExpiry')} />
              </div>
              <div>
                <label htmlFor="checkout-card-cvc" className="field-label">
                  CVC
                </label>
                <input
                  id="checkout-card-cvc"
                  name="cc-csc"
                  className="field-input font-mono tracking-[0.08em]"
                  placeholder="123"
                  inputMode="numeric"
                  autoComplete="cc-csc"
                  maxLength={4}
                  value={cardCvc}
                  disabled={disabled}
                  onChange={(event) => onFieldChange('cardCvc', digitsOnly(event.target.value).slice(0, 4))}
                  onBlur={() => onFieldBlur('cardCvc')}
                  aria-invalid={Boolean(showError('cardCvc'))}
                  aria-describedby={showError('cardCvc') ? 'checkout-card-cvc-error' : undefined}
                />
                <FieldError id="checkout-card-cvc-error" message={showError('cardCvc')} />
              </div>
            </div>
          </div>

          <p id="checkout-card-hint" className="mt-3.5 text-[11px] leading-relaxed text-muted-2">
            Demo payments only. Use <span className="font-mono text-muted">4242 4242 4242 4242</span> for an approval, or{' '}
            <span className="font-mono text-muted">4000 0000 0000 0002</span> to simulate a declined payment. No real
            card is charged.
          </p>
        </div>
      ) : (
        <div className="mt-5 flex items-start gap-4 border border-line bg-[#14120f] p-5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center border border-[rgba(214,173,101,0.4)] text-gold">
            {method === 'apple-pay' ? <Smartphone size={18} aria-hidden="true" /> : <Wallet size={18} aria-hidden="true" />}
          </span>
          <div>
            <p className="text-[13px] font-semibold text-cream">
              {method === 'apple-pay' ? 'Pay with Apple Pay' : 'Pay with PayPal'}
            </p>
            <p className="mt-1 max-w-[58ch] text-[12px] leading-relaxed text-muted">
              {method === 'apple-pay'
                ? 'You will authorize the payment with Apple Pay after reviewing your order. In this demo, the wallet authorization is simulated and always succeeds.'
                : 'You will be taken to PayPal to approve the payment after reviewing your order. In this demo, the PayPal approval is simulated and always succeeds.'}
            </p>
            <p className="mt-2 text-[10.5px] uppercase tracking-[0.14em] text-muted-2">
              Integration point · provider SDK mounts here
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
