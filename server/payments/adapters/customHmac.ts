import crypto from 'node:crypto';
import net from 'node:net';
import { env } from '../../config/env';
import type {
  PaymentProviderAdapter,
  PaymentSessionRequest,
  PaymentSessionResult,
  RefundRequest,
  RefundResult,
  VerifiedWebhookEvent,
} from '../types';

function isPublicHttpsUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
    if (net.isIP(host)) {
      if (
        host === '127.0.0.1' ||
        host === '::1' ||
        host.startsWith('10.') ||
        host.startsWith('192.168.') ||
        host.startsWith('169.254.') ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host)
      ) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

export class CustomHmacAdapter implements PaymentProviderAdapter {
  readonly name = 'custom_hmac';

  isConfigured(): boolean {
    return Boolean(
      env.payment.customApiBaseUrl &&
        isPublicHttpsUrl(env.payment.customApiBaseUrl) &&
        env.payment.customSecretKey &&
        env.payment.customWebhookSecret,
    );
  }

  async createCheckoutSession(req: PaymentSessionRequest): Promise<PaymentSessionResult> {
    if (!this.isConfigured()) {
      throw new Error('Custom payment gateway URL and secrets are not properly configured.');
    }

    const base = env.payment.customApiBaseUrl.replace(/\/$/, '');
    const response = await fetch(`${base}/sessions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.payment.customSecretKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': req.idempotencyKey,
      },
      body: JSON.stringify({
        orderId: req.orderId,
        orderNumber: req.orderNumber,
        amountMinor: req.amountMinor,
        currency: req.currency,
        customerEmail: req.customerEmail,
        returnUrl: req.returnUrl,
        cancelUrl: req.cancelUrl,
        notifyUrl: req.notifyUrl,
      }),
    });

    const data = (await response.json()) as { sessionId?: string; redirectUrl?: string; error?: string };
    if (!response.ok || !data.sessionId || !data.redirectUrl) {
      throw new Error(data.error || 'Payment gateway failed to create checkout session.');
    }

    return {
      orderId: req.orderId,
      provider: this.name,
      sessionId: data.sessionId,
      redirectUrl: data.redirectUrl,
    };
  }

  async verifyWebhook(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): Promise<VerifiedWebhookEvent> {
    if (!env.payment.customWebhookSecret) {
      throw new Error('Custom payment webhook secret is not configured.');
    }
    const sig = String(headers['x-payment-signature'] || '');
    if (!sig) throw new Error('Missing X-Payment-Signature header.');

    const expected = crypto
      .createHmac('sha256', env.payment.customWebhookSecret)
      .update(rawBody)
      .digest('hex');

    const bufA = Buffer.from(sig, 'hex');
    const bufB = Buffer.from(expected, 'hex');
    if (bufA.length === 0 || bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
      throw new Error('Invalid payment webhook signature.');
    }

    const payload = JSON.parse(rawBody.toString('utf8')) as {
      eventId: string;
      orderId: string;
      status: 'paid' | 'failed' | 'authorized' | 'refunded';
      transactionId?: string;
      amountMinor?: number;
      currency?: string;
    };

    if (!payload.eventId || !payload.orderId || !payload.status) {
      throw new Error('Malformed payment webhook payload.');
    }

    return {
      eventId: payload.eventId,
      orderId: payload.orderId,
      provider: this.name,
      paymentStatus: payload.status,
      orderStatus: payload.status === 'paid' ? 'paid' : payload.status === 'refunded' ? 'refunded' : 'pending',
      transactionId: payload.transactionId,
      amountMinor: payload.amountMinor,
      currency: payload.currency,
    };
  }

  async createRefund(req: RefundRequest): Promise<RefundResult> {
    if (!this.isConfigured()) {
      throw new Error('Custom payment gateway is not configured.');
    }
    const base = env.payment.customApiBaseUrl.replace(/\/$/, '');
    const response = await fetch(`${base}/refunds`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.payment.customSecretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(req),
    });

    const data = (await response.json()) as { refundId?: string; status?: 'succeeded' | 'pending'; error?: string };
    if (!response.ok || !data.refundId) {
      throw new Error(data.error || 'Refund failed at payment gateway.');
    }
    return {
      refundId: data.refundId,
      provider: this.name,
      status: data.status ?? 'pending',
      amountMinor: req.amountMinor,
      currency: req.currency,
    };
  }
}
