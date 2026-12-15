import { getDb } from '../db/d1';
import { ensureSchema } from '../db/schema';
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
  idempotencyKey?: string;
  session?: PaymentSessionResult;
  createdAt: string;
  updatedAt: string;
}

interface PaymentLedgerRow {
  order_id: string;
  owner_uid: string;
  provider: string;
  session_id: string | null;
  transaction_id: string | null;
  amount_minor: number;
  currency: 'USD';
  payment_status: ServerPaymentStatus;
  order_status: ServerOrderStatus;
  refund_id: string | null;
  idempotency_key: string | null;
  session_payload_json: string | null;
  created_at: string;
  updated_at: string;
}

function mapLedgerRow(row: PaymentLedgerRow): PaymentLedgerEntry {
  let session: PaymentSessionResult | undefined;
  if (row.session_payload_json) {
    try {
      session = JSON.parse(row.session_payload_json) as PaymentSessionResult;
    } catch {
      session = undefined;
    }
  }
  return {
    orderId: row.order_id,
    ownerUid: row.owner_uid,
    provider: row.provider,
    ...(row.session_id ? { sessionId: row.session_id } : {}),
    ...(row.transaction_id ? { transactionId: row.transaction_id } : {}),
    amountMinor: Number(row.amount_minor),
    currency: row.currency,
    paymentStatus: row.payment_status,
    orderStatus: row.order_status,
    ...(row.refund_id ? { refundId: row.refund_id } : {}),
    ...(row.idempotency_key ? { idempotencyKey: row.idempotency_key } : {}),
    ...(session ? { session } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export const paymentStore = {
  async get(orderId: string): Promise<PaymentLedgerEntry | undefined> {
    await ensureSchema();
    const db = getDb();
    const row = await db.first<PaymentLedgerRow>(
      'SELECT * FROM payment_ledger WHERE order_id = ? LIMIT 1',
      [orderId],
    );
    return row ? mapLedgerRow(row) : undefined;
  },

  async upsertInitiation(params: {
    orderId: string;
    ownerUid: string;
    amountMinor: number;
    currency: 'USD';
    session: PaymentSessionResult;
    idempotencyKey: string;
  }): Promise<PaymentLedgerEntry> {
    await ensureSchema();
    const db = getDb();
    const now = new Date().toISOString();
    const existing = await this.get(params.orderId);

    await db.execute(
      `INSERT INTO payment_ledger (
        order_id, owner_uid, provider, session_id, transaction_id, amount_minor,
        currency, payment_status, order_status, refund_id, idempotency_key,
        session_payload_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(order_id) DO UPDATE SET
        owner_uid = excluded.owner_uid,
        provider = excluded.provider,
        session_id = excluded.session_id,
        amount_minor = excluded.amount_minor,
        idempotency_key = excluded.idempotency_key,
        session_payload_json = excluded.session_payload_json,
        updated_at = excluded.updated_at`,
      [
        params.orderId,
        params.ownerUid,
        params.session.provider,
        params.session.sessionId,
        existing?.transactionId ?? null,
        params.amountMinor,
        params.currency,
        existing?.paymentStatus ?? 'unpaid',
        existing?.orderStatus ?? 'pending',
        existing?.refundId ?? null,
        params.idempotencyKey,
        JSON.stringify(params.session),
        existing?.createdAt ?? now,
        now,
      ],
    );

    return (await this.get(params.orderId))!;
  },

  async getByIdempotency(
    orderId: string,
    idempotencyKey: string,
  ): Promise<PaymentSessionResult | undefined> {
    const entry = await this.get(orderId);
    if (!entry || entry.idempotencyKey !== idempotencyKey) return undefined;
    return entry.session;
  },

  async getCachedSession(orderId: string): Promise<PaymentSessionResult | undefined> {
    const entry = await this.get(orderId);
    return entry?.session;
  },

  async hasProcessedWebhook(eventId: string): Promise<boolean> {
    await ensureSchema();
    const db = getDb();
    const row = await db.first<{ event_id: string }>(
      'SELECT event_id FROM processed_webhooks WHERE event_id = ? LIMIT 1',
      [eventId],
    );
    return Boolean(row);
  },

  async applyWebhookEvent(params: {
    eventId: string;
    orderId: string;
    provider: string;
    paymentStatus: ServerPaymentStatus;
    orderStatus: ServerOrderStatus;
    transactionId?: string;
    amountMinor?: number;
  }): Promise<PaymentLedgerEntry> {
    await ensureSchema();
    const db = getDb();
    const now = new Date().toISOString();

    await db.execute(
      `INSERT INTO processed_webhooks (event_id, order_id, provider, processed_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(event_id) DO NOTHING`,
      [params.eventId, params.orderId, params.provider, now],
    );

    const existing = await this.get(params.orderId);
    await db.execute(
      `INSERT INTO payment_ledger (
        order_id, owner_uid, provider, session_id, transaction_id, amount_minor,
        currency, payment_status, order_status, refund_id, idempotency_key,
        session_payload_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'USD', ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(order_id) DO UPDATE SET
        provider = excluded.provider,
        transaction_id = COALESCE(excluded.transaction_id, payment_ledger.transaction_id),
        amount_minor = CASE WHEN excluded.amount_minor > 0 THEN excluded.amount_minor ELSE payment_ledger.amount_minor END,
        payment_status = excluded.payment_status,
        order_status = excluded.order_status,
        updated_at = excluded.updated_at`,
      [
        params.orderId,
        existing?.ownerUid ?? '',
        params.provider,
        existing?.sessionId ?? null,
        params.transactionId ?? existing?.transactionId ?? null,
        params.amountMinor ?? existing?.amountMinor ?? 0,
        params.paymentStatus,
        params.orderStatus,
        existing?.refundId ?? null,
        existing?.idempotencyKey ?? null,
        existing?.session ? JSON.stringify(existing.session) : null,
        existing?.createdAt ?? now,
        now,
      ],
    );

    return (await this.get(params.orderId))!;
  },

  async markRefunded(orderId: string, refundId: string): Promise<PaymentLedgerEntry | undefined> {
    await ensureSchema();
    const db = getDb();
    const existing = await this.get(orderId);
    if (!existing) return undefined;

    await db.execute(
      `UPDATE payment_ledger
       SET payment_status = 'refunded', order_status = 'refunded', refund_id = ?, updated_at = ?
       WHERE order_id = ?`,
      [refundId, new Date().toISOString(), orderId],
    );
    return this.get(orderId);
  },
};
