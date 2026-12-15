import { env } from '../config/env';
import { CustomHmacAdapter } from './adapters/customHmac';
import { PayHereAdapter } from './adapters/payhere';
import { StripeAdapter } from './adapters/stripe';
import type { PaymentProviderAdapter } from './types';

const adapters: Record<string, PaymentProviderAdapter> = {
  payhere: new PayHereAdapter(),
  stripe: new StripeAdapter(),
  custom_hmac: new CustomHmacAdapter(),
};

export function getActivePaymentAdapter(): PaymentProviderAdapter | null {
  const key = env.payment.provider;
  if (!key || key === 'none') return null;
  return adapters[key] ?? null;
}

export function getPayHereAdapter(): PayHereAdapter {
  return adapters.payhere as PayHereAdapter;
}
