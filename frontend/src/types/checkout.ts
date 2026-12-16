import type { PaymentMethodId } from './booking';

export interface CheckoutFormValues {
  fullName: string;
  email: string;
  countryCode: string;
  phoneCountry: string;
  phoneNumber: string;
  paymentMethod: PaymentMethodId;
  cardNumber: string;
  cardExpiry: string;
  cardCvc: string;
  cardholderName: string;
}

export type CheckoutField = keyof CheckoutFormValues;

export type CheckoutErrors = Partial<Record<CheckoutField, string>>;

export interface CheckoutSubmission {
  values: CheckoutFormValues;
  /** Token handed to the payment provider integration point. */
  paymentToken: string;
}
