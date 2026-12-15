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

function md5Upper(input: string): string {
  return crypto.createHash('md5').update(input, 'utf8').digest('hex').toUpperCase();
}

function timingSafeStrEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export class PayHereAdapter implements PaymentProviderAdapter {
  readonly name = 'payhere';

  isConfigured(): boolean {
    return Boolean(env.payment.payhereMerchantId && env.payment.payhereMerchantSecret);
  }

  getCheckoutActionUrl(): string {
    return env.payment.sandbox
      ? 'https://sandbox.payhere.lk/pay/checkout'
      : 'https://www.payhere.lk/pay/checkout';
  }

  async createCheckoutSession(req: PaymentSessionRequest): Promise<PaymentSessionResult> {
    if (!this.isConfigured()) {
      throw new Error('PayHere merchant credentials are not configured.');
    }

    const merchantId = env.payment.payhereMerchantId;
    const merchantSecret = env.payment.payhereMerchantSecret;
    const amountFormatted = (req.amountMinor / 100).toFixed(2);
    const secretHash = md5Upper(merchantSecret);
    const hash = md5Upper(`${merchantId}${req.orderId}${amountFormatted}${req.currency}${secretHash}`);

    const formFields: Record<string, string> = {
      merchant_id: merchantId,
      return_url: req.returnUrl,
      cancel_url: req.cancelUrl,
      notify_url: req.notifyUrl,
      order_id: req.orderId,
      items: `ELYON VOSS Order ${req.orderNumber}`,
      currency: req.currency,
      amount: amountFormatted,
      first_name: req.shippingAddress.firstName,
      last_name: req.shippingAddress.lastName,
      email: req.customerEmail,
      phone: req.shippingAddress.phone || '',
      address: req.shippingAddress.line1,
      city: req.shippingAddress.city,
      country: req.shippingAddress.country,
      hash,
    };

    const sessionId = `ph_${req.orderId}_${req.idempotencyKey.slice(0, 8)}`;
    return {
      orderId: req.orderId,
      provider: this.name,
      sessionId,
      redirectUrl: `/api/v1/payments/payhere/redirect/${encodeURIComponent(req.orderId)}`,
      formFields,
    };
  }

  async verifyWebhook(
    _rawBody: Buffer,
    _headers: Record<string, string | string[] | undefined>,
    parsedBody: unknown,
  ): Promise<VerifiedWebhookEvent> {
    if (!this.isConfigured()) {
      throw new Error('PayHere credentials are not configured.');
    }
    const body = (parsedBody && typeof parsedBody === 'object' ? parsedBody : {}) as Record<string, unknown>;
    const merchantId = String(body.merchant_id || '');
    const orderId = String(body.order_id || '');
    const payhereAmount = String(body.payhere_amount || '');
    const payhereCurrency = String(body.payhere_currency || '');
    const statusCode = String(body.status_code || '');
    const md5sig = String(body.md5sig || '').toUpperCase();
    const paymentId = String(body.payment_id || '');

    if (!merchantId || !orderId || !payhereAmount || !payhereCurrency || !statusCode || !md5sig) {
      throw new Error('Missing required PayHere webhook parameters.');
    }

    if (merchantId !== env.payment.payhereMerchantId) {
      throw new Error('PayHere merchant_id mismatch.');
    }

    const expectedSig = md5Upper(
      `${merchantId}${orderId}${payhereAmount}${payhereCurrency}${statusCode}${md5Upper(env.payment.payhereMerchantSecret)}`,
    );

    if (!timingSafeStrEqual(md5sig, expectedSig)) {
      throw new Error('Invalid PayHere webhook signature.');
    }

    const codeNum = Number(statusCode);
    const amountMinor = Math.round(Number(payhereAmount) * 100);
    const paymentStatus =
      codeNum === 2 ? 'paid' : codeNum === 0 ? 'authorized' : 'failed';
    const orderStatus =
      codeNum === 2 ? 'paid' : 'pending';

    return {
      eventId: `payhere:${orderId}:${paymentId || statusCode}`,
      orderId,
      provider: this.name,
      paymentStatus,
      orderStatus,
      transactionId: paymentId || undefined,
      amountMinor: Number.isFinite(amountMinor) ? amountMinor : undefined,
      currency: payhereCurrency,
    };
  }

  async createRefund(req: RefundRequest): Promise<RefundResult> {
    if (!this.isConfigured() || !req.transactionId) {
      throw new Error('PayHere refund requires configured credentials and a transactionId.');
    }
    // PayHere Merchant API refund endpoint requires OAuth token configured via PAYHERE_MERCHANT_SECRET
    throw new Error('PayHere automated refund API requires Merchant API OAuth credentials; process refund via PayHere Merchant Portal or configure PayHere OAuth.');
  }
}
