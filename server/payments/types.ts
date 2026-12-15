export type ServerOrderStatus =
  | 'pending'
  | 'paid'
  | 'processing'
  | 'shipped'
  | 'delivered'
  | 'cancelled'
  | 'refunded';

export type ServerPaymentStatus =
  | 'unpaid'
  | 'authorized'
  | 'paid'
  | 'failed'
  | 'refunded';

export interface PaymentAddress {
  firstName: string;
  lastName: string;
  line1: string;
  line2?: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
  phone?: string;
}

export interface PaymentSessionRequest {
  orderId: string;
  orderNumber: string;
  ownerUid: string;
  amountMinor: number;
  currency: 'USD';
  customerEmail: string;
  customerName: string;
  shippingAddress: PaymentAddress;
  returnUrl: string;
  cancelUrl: string;
  notifyUrl: string;
  idempotencyKey: string;
}

export interface PaymentSessionResult {
  orderId: string;
  provider: string;
  sessionId: string;
  redirectUrl?: string;
  clientSecret?: string;
  formFields?: Record<string, string>;
}

export interface VerifiedWebhookEvent {
  eventId: string;
  orderId: string;
  provider: string;
  paymentStatus: ServerPaymentStatus;
  orderStatus: ServerOrderStatus;
  transactionId?: string;
  amountMinor?: number;
  currency?: string;
}

export interface RefundRequest {
  orderId: string;
  transactionId?: string;
  amountMinor: number;
  currency: 'USD';
  reason: string;
}

export interface RefundResult {
  refundId: string;
  provider: string;
  status: 'succeeded' | 'pending';
  amountMinor: number;
  currency: string;
}

export interface PaymentProviderAdapter {
  readonly name: string;
  isConfigured(): boolean;
  createCheckoutSession(req: PaymentSessionRequest): Promise<PaymentSessionResult>;
  verifyWebhook(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
    parsedBody: unknown,
  ): Promise<VerifiedWebhookEvent>;
  createRefund(req: RefundRequest): Promise<RefundResult>;
}
