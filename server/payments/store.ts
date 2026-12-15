import type {
  PaymentSessionResult,
  ServerOrderStatus,
  ServerPaymentStatus,
} from './types';

export interface PaymentLedgerEntry {
  orderId: string;
  ownerUid: string;
  provider: string;
  sessionId?: string;
  transactionId?: string;
  amountMinor: number;
  currency: 'USD';
  paymentStatus: ServerPaymentStatus;
  orderStatus: ServerOrderStatus;
  refundId?: string;
  createdAt: string;
  updatedAt: string;
}

const ledger = new Map<string, PaymentLedgerEntry>();
const sessionCache = new Map<string, PaymentSessionResult>();
const idempotencyCache = new Map<string, PaymentSessionResult>();
const processedWebhooks = new Set<string>();

export const paymentStore = {
  get(orderId: string): PaymentLedgerEntry | undefined {
    return ledger.get(orderId);
  },

  upsertInitiation(params: {
    orderId: string;
    ownerUid: string;
    amountMinor: number;
    currency: 'USD';
    session: PaymentSessionResult;
    idempotencyKey: string;
  }): PaymentLedgerEntry {
    const now = new Date().toISOString();
    const existing = ledger.get(params.orderId);
    const entry: PaymentLedgerEntry = {
      orderId: params.orderId,
      ownerUid: params.ownerUid,
      provider: params.session.provider,
      sessionId: params.session.sessionId,
      transactionId: existing?.transactionId,
      amountMinor: params.amountMinor,
      currency: params.currency,
      paymentStatus: existing?.paymentStatus ?? 'unpaid',
      orderStatus: existing?.orderStatus ?? 'pending',
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    ledger.set(params.orderId, entry);
    sessionCache.set(params.orderId, params.session);
    idempotencyCache.set(`${params.orderId}:${params.idempotencyKey}`, params.session);
    return entry;
  },

  getByIdempotency(orderId: string, idempotencyKey: string): PaymentSessionResult | undefined {
    return idempotencyCache.get(`${orderId}:${idempotencyKey}`);
  },

  getCachedSession(orderId: string): PaymentSessionResult | undefined {
    return sessionCache.get(orderId);
  },

  hasProcessedWebhook(eventId: string): boolean {
    return processedWebhooks.has(eventId);
  },

  applyWebhookEvent(params: {
    eventId: string;
    orderId: string;
    provider: string;
    paymentStatus: ServerPaymentStatus;
    orderStatus: ServerOrderStatus;
    transactionId?: string;
    amountMinor?: number;
  }): PaymentLedgerEntry {
    processedWebhooks.add(params.eventId);
    const now = new Date().toISOString();
    const existing = ledger.get(params.orderId);
    const entry: PaymentLedgerEntry = {
      orderId: params.orderId,
      ownerUid: existing?.ownerUid ?? '',
      provider: params.provider,
      sessionId: existing?.sessionId,
      transactionId: params.transactionId ?? existing?.transactionId,
      amountMinor: params.amountMinor ?? existing?.amountMinor ?? 0,
      currency: 'USD',
      paymentStatus: params.paymentStatus,
      orderStatus: params.orderStatus,
      refundId: existing?.refundId,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    ledger.set(params.orderId, entry);
    return entry;
  },

  markRefunded(orderId: string, refundId: string): PaymentLedgerEntry | undefined {
    const existing = ledger.get(orderId);
    if (!existing) return undefined;
    const updated: PaymentLedgerEntry = {
      ...existing,
      paymentStatus: 'refunded',
      orderStatus: 'refunded',
      refundId,
      updatedAt: new Date().toISOString(),
    };
    ledger.set(orderId, updated);
    return updated;
  },
};
