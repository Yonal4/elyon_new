import { Router, type Response } from 'express';
import { z } from 'zod';
import { shippingTable } from '../../shared/pricing';
import { commerceRepo, DomainError } from '../db/repositories/commerceRepo';
import { usersRepo } from '../db/repositories/usersRepo';
import { requireAdmin, requireAuth } from '../middleware/auth';
import { strictLimiter } from '../middleware/security';
import { getActivePaymentAdapter } from '../payments/registry';
import { paymentStore } from '../payments/store';

export const commerceRouter = Router();

const addressSchema = z.object({
  id: z.string().max(128).optional(),
  firstName: z.string().min(1).max(100),
  lastName: z.string().min(1).max(100),
  line1: z.string().min(1).max(200),
  line2: z.string().max(200).optional(),
  city: z.string().min(1).max(100),
  region: z.string().max(100).default(''),
  postalCode: z.string().min(1).max(32),
  country: z.string().min(2).max(2),
  phone: z.string().max(40).optional(),
});

const profilePatchSchema = z.object({
  firstName: z.string().min(1).max(100).optional(),
  lastName: z.string().min(1).max(100).optional(),
  phone: z.string().max(40).nullable().optional(),
  marketingOptIn: z.boolean().optional(),
});

const addCartItemSchema = z.object({
  variantId: z.string().min(1).max(128),
  quantity: z.number().int().min(1).max(99).default(1),
});

const updateCartItemSchema = z.object({
  quantity: z.number().int().min(0).max(99),
});

const applyDiscountSchema = z.object({
  code: z.string().min(1).max(40),
});

const mergeCartSchema = z.object({
  items: z
    .array(
      z.object({
        variantId: z.string().min(1).max(128),
        quantity: z.number().int().min(1).max(99),
      }),
    )
    .max(50)
    .default([]),
  discountCode: z.string().max(40).optional(),
});

const createOrderSchema = z.object({
  email: z.string().email().max(254),
  shippingAddress: addressSchema,
  billingAddress: addressSchema,
  shippingMethodId: z.string().min(1).max(40),
});

const orderStatusSchema = z.object({
  status: z.enum(['pending', 'paid', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded']),
  trackingNumber: z.string().max(120).optional(),
});

const discountSchema = z.object({
  code: z.string().min(3).max(24),
  type: z.enum(['percentage', 'fixed', 'free_shipping']),
  value: z.number().int().min(0).max(100_000_000),
  minSubtotal: z
    .object({
      amount: z.number().int().min(0).max(100_000_000),
      currency: z.literal('USD').default('USD'),
    })
    .optional(),
  usageLimit: z.number().int().positive().max(1_000_000).optional(),
  startsAt: z.string().min(4).max(60).default(() => new Date().toISOString()),
  endsAt: z.string().max(60).optional(),
  active: z.boolean().default(true),
});

const settingsPatchSchema = z.object({
  storeName: z.string().min(1).max(120).optional(),
  supportEmail: z.string().email().max(254).optional(),
  freeShippingThreshold: z
    .object({
      amount: z.number().int().min(0).max(100_000_000),
      currency: z.literal('USD').default('USD'),
    })
    .optional(),
  taxRate: z.number().min(0).max(1).optional(),
  lowStockThreshold: z.number().int().min(0).max(10_000).optional(),
  maintenanceMode: z.boolean().optional(),
});

function handleDomainError(err: unknown, res: Response): void {
  if (err instanceof DomainError) {
    res.status(err.status).json({
      code: err.code,
      message: err.message,
      ...(err.fields ? { fields: err.fields } : {}),
    });
    return;
  }
  throw err;
}

/* ---------------- Public store helpers ---------------- */

commerceRouter.get('/shipping-methods', (req, res) => {
  const country = typeof req.query.country === 'string' ? req.query.country : 'US';
  res.json(shippingTable(country));
});

commerceRouter.get('/settings', async (_req, res) => {
  res.json(await commerceRepo.getStoreSettings());
});

commerceRouter.get('/discounts/validate', async (req, res) => {
  const code = typeof req.query.code === 'string' ? req.query.code.trim().toUpperCase() : '';
  const discount = await commerceRepo.getDiscountByCode(code);
  if (!discount || !discount.active) {
    res.status(404).json({ code: 'invalid_discount', message: 'This code is not valid.' });
    return;
  }
  if (discount.endsAt && Date.now() > Date.parse(discount.endsAt)) {
    res.status(404).json({ code: 'invalid_discount', message: 'This discount code has expired.' });
    return;
  }
  if (discount.usageLimit && discount.usageCount >= discount.usageLimit) {
    res.status(404).json({ code: 'invalid_discount', message: 'This discount code has reached its usage limit.' });
    return;
  }
  res.json(discount);
});

/* ---------------- Account ---------------- */

commerceRouter.get('/account/profile', requireAuth, async (req, res) => {
  const user = req.authUser!;
  const profile = await usersRepo.ensureUser({
    id: user.uid,
    email: user.email || `${user.uid}@account.local`,
    role: user.role,
  });
  res.json({ ...profile, role: user.role });
});

commerceRouter.patch('/account/profile', strictLimiter, requireAuth, async (req, res) => {
  const parsed = profilePatchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ code: 'validation_error', message: 'Invalid profile details.' });
    return;
  }
  const user = req.authUser!;
  await usersRepo.ensureUser({
    id: user.uid,
    email: user.email || `${user.uid}@account.local`,
    role: user.role,
  });
  const updated = await usersRepo.updateProfile(
    user.uid,
    {
      ...parsed.data,
      phone: parsed.data.phone === null ? '' : parsed.data.phone,
    },
    user.role,
  );
  res.json(updated);
});

commerceRouter.post('/account/addresses', strictLimiter, requireAuth, async (req, res) => {
  const parsed = addressSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ code: 'validation_error', message: 'Invalid address fields.' });
    return;
  }
  const user = req.authUser!;
  await usersRepo.ensureUser({
    id: user.uid,
    email: user.email || `${user.uid}@account.local`,
    role: user.role,
  });
  const updated = await usersRepo.saveAddress(user.uid, parsed.data, user.role);
  res.json(updated);
});

commerceRouter.delete('/account/addresses/:id', strictLimiter, requireAuth, async (req, res) => {
  const user = req.authUser!;
  const updated = await usersRepo.deleteAddress(user.uid, String(req.params.id || ''), user.role);
  if (!updated) {
    res.status(404).json({ code: 'not_found', message: 'Account not found.' });
    return;
  }
  res.json(updated);
});

/* ---------------- Cart ---------------- */

commerceRouter.get('/cart', requireAuth, async (req, res) => {
  const cart = await commerceRepo.hydrateCartForUser(req.authUser!.uid);
  res.json(cart);
});

commerceRouter.post('/cart/items', requireAuth, async (req, res) => {
  const parsed = addCartItemSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ code: 'validation_error', message: 'Invalid cart item.' });
    return;
  }
  try {
    const cart = await commerceRepo.addCartItem(
      req.authUser!.uid,
      parsed.data.variantId,
      parsed.data.quantity,
    );
    res.json(cart);
  } catch (err) {
    handleDomainError(err, res);
  }
});

commerceRouter.patch('/cart/items/:itemId', requireAuth, async (req, res) => {
  const parsed = updateCartItemSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ code: 'validation_error', message: 'Invalid item quantity.' });
    return;
  }
  const cart = await commerceRepo.updateCartItem(
    req.authUser!.uid,
    String(req.params.itemId || ''),
    parsed.data.quantity,
  );
  res.json(cart);
});

commerceRouter.delete('/cart/items/:itemId', requireAuth, async (req, res) => {
  const cart = await commerceRepo.removeCartItem(
    req.authUser!.uid,
    String(req.params.itemId || ''),
  );
  res.json(cart);
});

commerceRouter.post('/cart/discount', requireAuth, async (req, res) => {
  const parsed = applyDiscountSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ code: 'validation_error', message: 'Enter a valid discount code.' });
    return;
  }
  try {
    const cart = await commerceRepo.applyCartDiscount(req.authUser!.uid, parsed.data.code);
    res.json(cart);
  } catch (err) {
    handleDomainError(err, res);
  }
});

commerceRouter.delete('/cart/discount', requireAuth, async (req, res) => {
  const cart = await commerceRepo.removeCartDiscount(req.authUser!.uid);
  res.json(cart);
});

commerceRouter.delete('/cart', requireAuth, async (req, res) => {
  const cart = await commerceRepo.clearCart(req.authUser!.uid);
  res.json(cart);
});

commerceRouter.post('/cart/merge', requireAuth, async (req, res) => {
  const parsed = mergeCartSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(422).json({ code: 'validation_error', message: 'Invalid guest cart payload.' });
    return;
  }
  const cart = await commerceRepo.mergeGuestCart(
    req.authUser!.uid,
    parsed.data.items,
    parsed.data.discountCode,
  );
  res.json(cart);
});

/* ---------------- Orders ---------------- */

commerceRouter.post('/orders', strictLimiter, requireAuth, async (req, res) => {
  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({
      code: 'validation_error',
      message: 'Please review your shipping details.',
      fields: Object.fromEntries(parsed.error.issues.map((i) => [i.path.join('.') || 'form', i.message])),
    });
    return;
  }
  try {
    await usersRepo.ensureUser({
      id: req.authUser!.uid,
      email: req.authUser!.email || parsed.data.email,
      firstName: parsed.data.shippingAddress.firstName,
      lastName: parsed.data.shippingAddress.lastName,
      role: req.authUser!.role,
    });
    const order = await commerceRepo.createOrderFromCart(req.authUser!.uid, parsed.data);
    res.status(201).json(order);
  } catch (err) {
    handleDomainError(err, res);
  }
});

commerceRouter.get('/orders', requireAuth, async (req, res) => {
  const orders = await commerceRepo.listOrdersByCustomer(req.authUser!.uid);
  res.json(orders);
});

commerceRouter.get('/orders/:id', requireAuth, async (req, res) => {
  const orderId = String(req.params.id || '');
  const order = await commerceRepo.getOrderById(orderId);
  if (!order) {
    res.status(404).json({ code: 'not_found', message: 'Order not found.' });
    return;
  }
  if (order.customerId !== req.authUser!.uid && req.authUser!.role !== 'admin') {
    res.status(403).json({ code: 'forbidden', message: 'Access denied.' });
    return;
  }

  const ledger = await paymentStore.get(orderId);
  if (ledger && ledger.paymentStatus !== 'unpaid' && order.paymentStatus === 'unpaid') {
    res.json({
      ...order,
      paymentStatus: ledger.paymentStatus,
      status: ledger.orderStatus,
    });
    return;
  }

  res.json(order);
});

/* ---------------- Admin Orders, Customers, Discounts, Analytics, Settings ---------------- */

commerceRouter.get('/admin/orders', requireAuth, requireAdmin, async (req, res) => {
  const statusRaw = typeof req.query.status === 'string' ? req.query.status : undefined;
  const parsedStatus = orderStatusSchema.shape.status.safeParse(statusRaw);
  const page = req.query.page ? Number(req.query.page) : undefined;
  const pageSize = req.query.pageSize ? Number(req.query.pageSize) : undefined;

  const result = await commerceRepo.listAllOrders({
    status: parsedStatus.success ? parsedStatus.data : undefined,
    q: typeof req.query.q === 'string' ? req.query.q : undefined,
    page: Number.isFinite(page) ? page : undefined,
    pageSize: Number.isFinite(pageSize) ? pageSize : undefined,
  });
  res.json(result);
});

commerceRouter.get('/admin/orders/:id', requireAuth, requireAdmin, async (req, res) => {
  const order = await commerceRepo.getOrderById(String(req.params.id || ''));
  if (!order) {
    res.status(404).json({ code: 'not_found', message: 'Order not found.' });
    return;
  }
  res.json(order);
});

commerceRouter.patch('/admin/orders/:id/status', strictLimiter, requireAuth, requireAdmin, async (req, res) => {
  const parsed = orderStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ code: 'validation_error', message: 'Invalid order status update.' });
    return;
  }
  const orderId = String(req.params.id || '');
  const existing = await commerceRepo.getOrderById(orderId);
  if (!existing) {
    res.status(404).json({ code: 'not_found', message: 'Order not found.' });
    return;
  }

  if (parsed.data.status === 'refunded') {
    if (existing.paymentStatus !== 'paid') {
      res.status(422).json({
        code: 'order_unpaid',
        message: 'Unpaid orders cannot be refunded.',
      });
      return;
    }

    const ledger = await paymentStore.get(orderId);
    if (ledger && ledger.paymentStatus === 'paid') {
      const adapter = getActivePaymentAdapter();
      if (adapter && adapter.isConfigured()) {
        try {
          const refund = await adapter.createRefund({
            orderId,
            transactionId: ledger.transactionId,
            amountMinor: existing.total.amount,
            currency: 'USD',
            reason: 'Admin order refund',
          });
          await paymentStore.markRefunded(orderId, refund.refundId);
        } catch (err) {
          res.status(502).json({
            code: 'refund_failed',
            message: err instanceof Error ? err.message : 'Unable to process refund with provider.',
          });
          return;
        }
      }
    }
  }

  try {
    const updated = await commerceRepo.updateOrderStatus(
      orderId,
      parsed.data.status,
      parsed.data.trackingNumber,
    );
    res.json(updated);
  } catch (err) {
    handleDomainError(err, res);
  }
});

commerceRouter.get('/admin/customers', requireAuth, requireAdmin, async (req, res) => {
  const page = req.query.page ? Number(req.query.page) : undefined;
  const pageSize = req.query.pageSize ? Number(req.query.pageSize) : undefined;
  const list = await usersRepo.listCustomers({
    q: typeof req.query.q === 'string' ? req.query.q : undefined,
    page: Number.isFinite(page) ? page : undefined,
    pageSize: Number.isFinite(pageSize) ? pageSize : undefined,
  });
  res.json(list);
});

commerceRouter.get('/admin/customers/:id', requireAuth, requireAdmin, async (req, res) => {
  const customer = await usersRepo.getUserById(String(req.params.id || ''));
  if (!customer) {
    res.status(404).json({ code: 'not_found', message: 'Customer not found.' });
    return;
  }
  res.json(customer);
});

commerceRouter.get('/admin/discounts', requireAuth, requireAdmin, async (_req, res) => {
  res.json(await commerceRepo.listDiscounts());
});

commerceRouter.post('/admin/discounts', strictLimiter, requireAuth, requireAdmin, async (req, res) => {
  const parsed = discountSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ code: 'validation_error', message: 'Invalid discount fields.' });
    return;
  }
  const created = await commerceRepo.createDiscount(parsed.data);
  res.status(201).json(created);
});

commerceRouter.patch('/admin/discounts/:id', strictLimiter, requireAuth, requireAdmin, async (req, res) => {
  const parsed = discountSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ code: 'validation_error', message: 'Invalid discount update.' });
    return;
  }
  const updated = await commerceRepo.updateDiscount(String(req.params.id || ''), parsed.data);
  if (!updated) {
    res.status(404).json({ code: 'not_found', message: 'Discount not found.' });
    return;
  }
  res.json(updated);
});

commerceRouter.delete('/admin/discounts/:id', strictLimiter, requireAuth, requireAdmin, async (req, res) => {
  const deleted = await commerceRepo.deleteDiscount(String(req.params.id || ''));
  if (!deleted) {
    res.status(404).json({ code: 'not_found', message: 'Discount not found.' });
    return;
  }
  res.status(204).end();
});

commerceRouter.get('/admin/analytics/summary', requireAuth, requireAdmin, async (req, res) => {
  const to = typeof req.query.to === 'string' && req.query.to ? req.query.to : new Date().toISOString().slice(0, 10);
  const from =
    typeof req.query.from === 'string' && req.query.from
      ? req.query.from
      : new Date(Date.now() - 29 * 864e5).toISOString().slice(0, 10);
  res.json(await commerceRepo.getAnalyticsSummary({ from, to }));
});

commerceRouter.get('/admin/settings', requireAuth, requireAdmin, async (_req, res) => {
  res.json(await commerceRepo.getStoreSettings());
});

commerceRouter.patch('/admin/settings', strictLimiter, requireAuth, requireAdmin, async (req, res) => {
  const parsed = settingsPatchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ code: 'validation_error', message: 'Invalid settings update.' });
    return;
  }
  res.json(await commerceRepo.updateStoreSettings(parsed.data));
});
