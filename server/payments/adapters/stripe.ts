import crypto from 'node:crypto';
import { env } from '../../config/env';
import type {
  PaymentProviderAdapter,
  PaymentSessionRequest,
  PaymentSessionResult,
  RefundRequest,
  RefundResult,
  VerifiedWebhookEvent,
} from '../types';

function timingSafeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export class StripeAdapter implements PaymentProviderAdapter {
  readonly name = 'stripe';

  isConfigured(): boolean {
    return Boolean(env.payment.stripeSecretKey && env.payment.stripeWebhookSecret);
  }

  async createCheckoutSession(req: PaymentSessionRequest): Promise<PaymentSessionResult> {
    if (!this.isConfigured()) {
      throw new Error('Stripe credentials are not configured.');
    }

    const params = new URLSearchParams();
    params.set('mode', 'payment');
    params.set('success_url', req.returnUrl);
    params.set('cancel_url', req.cancelUrl);
    params.set('customer_email', req.customerEmail);
    params.set('client_reference_id', req.orderId);
    params.set('metadata[orderId]', req.orderId);
    params.set('metadata[orderNumber]', req.orderNumber);
    params.set('line_items[0][quantity]', '1');
    params.set('line_items[0][price_data][currency]', req.currency.toLowerCase());
    params.set('line_items[0][price_data][unit_amount]', String(req.amountMinor));
    params.set('line_items[0][price_data][product_data][name]', `ELYON VOSS Order ${req.orderNumber}`);

    const response = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.payment.stripeSecretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Idempotency-Key': req.idempotencyKey,
      },
      body: params.toString(),
    });

    const data = (await response.json()) as { id?: string; url?: string; error?: { message?: string } };
    if (!response.ok || !data.id || !data.url) {
      throw new Error(data.error?.message || 'Unable to create Stripe Checkout session.');
    }

    return {
      orderId: req.orderId,
      provider: this.name,
      sessionId: data.id,
      redirectUrl: data.url,
    };
  }

  async verifyWebhook(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): Promise<VerifiedWebhookEvent> {
    if (!env.payment.stripeWebhookSecret) {
      throw new Error('Stripe webhook secret is not configured.');
    }

    const sigHeader = String(headers['stripe-signature'] || '');
    const parts = Object.fromEntries(
      sigHeader.split(',').map((part) => {
        const [k, v] = part.split('=');
        return [k?.trim(), v?.trim()];
      }),
    ) as { t?: string; v1?: string };

    if (!parts.t || !parts.v1) {
      throw new Error('Missing Stripe-Signature header.');
    }

    const timestamp = Number(parts.t);
    if (!Number.isFinite(timestamp) || Math.abs(Date.now() / 1000 - timestamp) > 300) {
      throw new Error('Stripe webhook timestamp outside tolerance.');
    }

    const signedPayload = `${parts.t}.${rawBody.toString('utf8')}`;
    const expected = crypto
      .createHmac('sha256', env.payment.stripeWebhookSecret)
      .update(signedPayload, 'utf8')
      .digest('hex');

    if (!timingSafeHexEqual(parts.v1, expected)) {
      throw new Error('Invalid Stripe webhook signature.');
    }

    const event = JSON.parse(rawBody.toString('utf8')) as {
      id: string;
      type: string;
      data?: {
        object?: {
          id?: string;
          client_reference_id?: string;
          payment_intent?: string;
          amount_total?: number;
          currency?: string;
          metadata?: { orderId?: string };
        };
      };
    };

    const obj = event.data?.object ?? {};
    const orderId = obj.metadata?.orderId || obj.client_reference_id || '';
    if (!orderId) {
      throw new Error('Stripe webhook missing orderId.');
    }

    let paymentStatus: VerifiedWebhookEvent['paymentStatus'] = 'unpaid';
    let orderStatus: VerifiedWebhookEvent['orderStatus'] = 'pending';

    if (event.type === 'checkout.session.completed' || event.type === 'payment_intent.succeeded') {
      paymentStatus = 'paid';
      orderStatus = 'paid';
    } else if (event.type === 'payment_intent.payment_failed' || event.type === 'checkout.session.expired') {
      paymentStatus = 'failed';
      orderStatus = 'pending';
    } else if (event.type === 'charge.refunded') {
      paymentStatus = 'refunded';
      orderStatus = 'refunded';
    }

    return {
      eventId: event.id,
      orderId,
      provider: this.name,
      paymentStatus,
      orderStatus,
      transactionId: obj.payment_intent || obj.id,
      amountMinor: obj.amount_total,
      currency: obj.currency?.toUpperCase(),
    };
  }

  async createRefund(req: RefundRequest): Promise<RefundResult> {
    if (!env.payment.stripeSecretKey || !req.transactionId) {
      throw new Error('Stripe refund requires STRIPE_SECRET_KEY and a transactionId.');
    }

    const params = new URLSearchParams();
    params.set('payment_intent', req.transactionId);
    params.set('amount', String(req.amountMinor));

    const response = await fetch('https://api.stripe.com/v1/refunds', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.payment.stripeSecretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });

    const data = (await response.json()) as { id?: string; status?: string; error?: { message?: string } };
    if (!response.ok || !data.id) {
      throw new Error(data.error?.message || 'Unable to process Stripe refund.');
    }

    return {
      refundId: data.id,
      provider: this.name,
      status: data.status === 'succeeded' ? 'succeeded' : 'pending',
      amountMinor: req.amountMinor,
      currency: req.currency,
    };
  }
}
