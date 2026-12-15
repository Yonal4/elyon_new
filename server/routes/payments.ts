import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env';
import { requireAdmin, requireAuth } from '../middleware/auth';
import { strictLimiter } from '../middleware/security';
import { getActivePaymentAdapter, getPayHereAdapter } from '../payments/registry';
import { paymentStore } from '../payments/store';

export const paymentsRouter = Router();

const addressSchema = z.object({
  firstName: z.string().min(1).max(100),
  lastName: z.string().min(1).max(100),
  line1: z.string().min(1).max(200),
  line2: z.string().max(200).optional(),
  city: z.string().min(1).max(100),
  region: z.string().max(100).default(''),
  postalCode: z.string().min(1).max(32),
  country: z.string().length(2),
  phone: z.string().max(40).optional(),
});

const createSessionSchema = z.object({
  orderNumber: z.string().min(2).max(40),
  amountMinor: z.number().int().positive().max(100_000_000),
  currency: z.literal('USD').default('USD'),
  customerEmail: z.string().email().max(254),
  customerName: z.string().min(1).max(160).optional(),
  shippingAddress: addressSchema,
  idempotencyKey: z.string().min(4).max(128).optional(),
});

const refundSchema = z.object({
  amountMinor: z.number().int().positive().max(100_000_000),
  reason: z.string().min(3).max(240),
});

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function getBaseUrl(req: { headers: Record<string, string | string[] | undefined>; protocol?: string }): string {
  if (env.appUrl) return env.appUrl;
  const forwardedHost = (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0]?.trim();
  const host = forwardedHost || (req.headers.host as string | undefined) || `localhost:${env.port}`;
  const proto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim() || 'https';
  return `${proto}://${host}`;
}

paymentsRouter.post('/orders/:id/payment-session', strictLimiter, requireAuth, async (req, res) => {
  const orderId = String(req.params.id || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(orderId)) {
    res.status(400).json({ code: 'invalid_order_id', message: 'Invalid order identifier.' });
    return;
  }

  const existingLedger = paymentStore.get(orderId);
  if (existingLedger && (existingLedger.paymentStatus === 'paid' || existingLedger.paymentStatus === 'refunded')) {
    res.status(409).json({
      code: 'already_paid',
      message: 'Payment has already been completed for this order.',
    });
    return;
  }

  if (existingLedger && existingLedger.ownerUid && existingLedger.ownerUid !== req.authUser!.uid && req.authUser!.role !== 'admin') {
    res.status(403).json({ code: 'forbidden', message: 'You are not authorized to pay for this order.' });
    return;
  }

  const adapter = getActivePaymentAdapter();
  if (!adapter || !adapter.isConfigured()) {
    res.status(503).json({
      code: 'payment_provider_not_configured',
      message: 'Payment processing is not configured on the server yet. Your order has been saved as pending and no charge was made.',
    });
    return;
  }

  const parsed = createSessionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({
      code: 'validation_error',
      message: 'Invalid payment session request.',
      fields: Object.fromEntries(parsed.error.issues.map((i) => [i.path.join('.') || 'form', i.message])),
    });
    return;
  }

  const idempotencyKey =
    (req.headers['idempotency-key'] as string | undefined) ||
    parsed.data.idempotencyKey ||
    crypto.createHash('sha256').update(`${orderId}:${req.authUser!.uid}:${parsed.data.amountMinor}`).digest('hex');

  const cached = paymentStore.getByIdempotency(orderId, idempotencyKey);
  if (cached) {
    res.json(cached);
    return;
  }

  const baseUrl = getBaseUrl(req);
  const session = await adapter.createCheckoutSession({
    orderId,
    orderNumber: parsed.data.orderNumber,
    ownerUid: req.authUser!.uid,
    amountMinor: parsed.data.amountMinor,
    currency: parsed.data.currency,
    customerEmail: parsed.data.customerEmail,
    customerName:
      parsed.data.customerName ||
      `${parsed.data.shippingAddress.firstName} ${parsed.data.shippingAddress.lastName}`.trim(),
    shippingAddress: parsed.data.shippingAddress,
    returnUrl: `${baseUrl}/checkout/status/${encodeURIComponent(orderId)}`,
    cancelUrl: `${baseUrl}/checkout/status/${encodeURIComponent(orderId)}`,
    notifyUrl: `${baseUrl}/api/v1/webhooks/payments`,
    idempotencyKey,
  });

  paymentStore.upsertInitiation({
    orderId,
    ownerUid: req.authUser!.uid,
    amountMinor: parsed.data.amountMinor,
    currency: parsed.data.currency,
    session,
    idempotencyKey,
  });

  res.json(session);
});

paymentsRouter.get('/orders/:id/payment-status', requireAuth, (req, res) => {
  const orderId = String(req.params.id || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(orderId)) {
    res.status(400).json({ code: 'invalid_order_id', message: 'Invalid order identifier.' });
    return;
  }

  const entry = paymentStore.get(orderId);
  if (!entry) {
    res.json({ id: orderId, paymentStatus: 'unpaid', status: 'pending' });
    return;
  }

  if (entry.ownerUid && entry.ownerUid !== req.authUser!.uid && req.authUser!.role !== 'admin') {
    res.status(403).json({ code: 'forbidden', message: 'Access denied.' });
    return;
  }

  res.json({
    id: entry.orderId,
    paymentStatus: entry.paymentStatus,
    status: entry.orderStatus,
    provider: entry.provider,
    transactionId: entry.transactionId,
  });
});

paymentsRouter.get('/payments/payhere/redirect/:orderId', (req, res) => {
  const orderId = String(req.params.orderId || '').trim();
  const session = paymentStore.getCachedSession(orderId);
  if (!session || session.provider !== 'payhere' || !session.formFields) {
    res.status(404).send('Payment session not found or expired.');
    return;
  }

  const actionUrl = escapeHtmlAttr(getPayHereAdapter().getCheckoutActionUrl());
  const inputs = Object.entries(session.formFields)
    .map(([k, v]) => `<input type="hidden" name="${escapeHtmlAttr(k)}" value="${escapeHtmlAttr(v)}" />`)
    .join('\n');

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Redirecting to PayHere…</title></head>
  <body style="font-family:sans-serif;padding:40px;text-align:center;">
    <p>Redirecting to PayHere secure checkout…</p>
    <form id="ph" method="post" action="${actionUrl}">${inputs}<noscript><button type="submit">Continue to payment</button></noscript></form>
    <script>document.getElementById('ph').submit();</script>
  </body>
</html>`);
});

paymentsRouter.post('/webhooks/payments', async (req, res) => {
  const adapter = getActivePaymentAdapter();
  if (!adapter || !adapter.isConfigured()) {
    res.status(503).json({ code: 'payment_provider_not_configured', message: 'Payment provider not configured.' });
    return;
  }

  try {
    const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}), 'utf8');
    const event = await adapter.verifyWebhook(rawBody, req.headers, req.body);

    if (paymentStore.hasProcessedWebhook(event.eventId)) {
      res.json({ ok: true, deduplicated: true });
      return;
    }

    paymentStore.applyWebhookEvent(event);
    res.json({ ok: true, orderId: event.orderId, paymentStatus: event.paymentStatus });
  } catch (err) {
    res.status(400).json({
      code: 'invalid_webhook',
      message: err instanceof Error ? err.message : 'Webhook signature verification failed.',
    });
  }
});

paymentsRouter.post('/admin/orders/:id/refund', requireAuth, requireAdmin, async (req, res) => {
  const orderId = String(req.params.id || '').trim();
  const parsed = refundSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ code: 'validation_error', message: 'Invalid refund payload.' });
    return;
  }

  const entry = paymentStore.get(orderId);
  if (!entry || entry.paymentStatus !== 'paid') {
    res.status(409).json({ code: 'not_refundable', message: 'Only verified paid orders can be refunded.' });
    return;
  }

  const adapter = getActivePaymentAdapter();
  if (!adapter || !adapter.isConfigured()) {
    res.status(503).json({ code: 'payment_provider_not_configured', message: 'Payment provider is not configured.' });
    return;
  }

  try {
    const refund = await adapter.createRefund({
      orderId,
      transactionId: entry.transactionId,
      amountMinor: parsed.data.amountMinor,
      currency: 'USD',
      reason: parsed.data.reason,
    });
    paymentStore.markRefunded(orderId, refund.refundId);
    res.json(refund);
  } catch (err) {
    res.status(502).json({
      code: 'refund_failed',
      message: err instanceof Error ? err.message : 'Unable to process refund with provider.',
    });
  }
});
