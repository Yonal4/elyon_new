import crypto from 'node:crypto';
import type {
  Address,
  AnalyticsSummary,
  Cart,
  CartItem,
  Discount,
  Order,
  OrderLine,
  OrderStatus,
  Paginated,
  PaymentStatus,
  StoreSettings,
} from '../../../src/types/models';
import { computeCartTotals, DEFAULT_SETTINGS, shippingTable, usd } from '../../../shared/pricing';
import { getDb } from '../d1';
import { ensureSchema } from '../schema';
import { catalogRepo } from './catalogRepo';
import { usersRepo } from './usersRepo';

interface SettingsRow {
  id: string;
  store_name: string;
  support_email: string;
  currency: 'USD';
  free_shipping_threshold_cents: number;
  tax_rate: number;
  low_stock_threshold: number;
  maintenance_mode: number;
}

interface DiscountRow {
  id: string;
  code: string;
  type: 'percentage' | 'fixed' | 'free_shipping';
  value: number;
  min_subtotal_cents: number | null;
  usage_limit: number | null;
  usage_count: number;
  starts_at: string;
  ends_at: string | null;
  active: number;
}

interface OrderRow {
  id: string;
  number: string;
  customer_id: string | null;
  email: string;
  status: OrderStatus;
  payment_status: PaymentStatus;
  shipping_address_json: string;
  billing_address_json: string;
  shipping_method: string;
  discount_code: string | null;
  subtotal_cents: number;
  discount_cents: number;
  shipping_cents: number;
  tax_cents: number;
  total_cents: number;
  tracking_number: string | null;
  placed_at: string;
  updated_at: string;
}

interface OrderLineRow {
  id: string;
  order_id: string;
  product_id: string;
  variant_id: string;
  name: string;
  size: string;
  color: string;
  image_json: string;
  quantity: number;
  unit_price_cents: number;
  sort_order: number;
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapDiscount(r: DiscountRow): Discount {
  return {
    id: r.id,
    code: r.code,
    type: r.type,
    value: Number(r.value),
    ...(r.min_subtotal_cents !== null && r.min_subtotal_cents !== undefined
      ? { minSubtotal: usd(Number(r.min_subtotal_cents)) }
      : {}),
    ...(r.usage_limit !== null && r.usage_limit !== undefined
      ? { usageLimit: Number(r.usage_limit) }
      : {}),
    usageCount: Number(r.usage_count ?? 0),
    startsAt: r.starts_at,
    ...(r.ends_at ? { endsAt: r.ends_at } : {}),
    active: Boolean(r.active),
  };
}

function mapOrder(row: OrderRow, lines: OrderLine[]): Order {
  return {
    id: row.id,
    number: row.number,
    customerId: row.customer_id,
    email: row.email,
    status: row.status,
    paymentStatus: row.payment_status,
    lines,
    shippingAddress: safeJsonParse<Address>(row.shipping_address_json, {
      firstName: '',
      lastName: '',
      line1: '',
      city: '',
      region: '',
      postalCode: '',
      country: 'US',
    }),
    billingAddress: safeJsonParse<Address>(row.billing_address_json, {
      firstName: '',
      lastName: '',
      line1: '',
      city: '',
      region: '',
      postalCode: '',
      country: 'US',
    }),
    shippingMethod: row.shipping_method,
    subtotal: usd(Number(row.subtotal_cents)),
    discount: usd(Number(row.discount_cents)),
    shipping: usd(Number(row.shipping_cents)),
    tax: usd(Number(row.tax_cents)),
    total: usd(Number(row.total_cents)),
    ...(row.tracking_number ? { trackingNumber: row.tracking_number } : {}),
    placedAt: row.placed_at,
  };
}

async function hydrateOrders(rows: OrderRow[]): Promise<Order[]> {
  if (rows.length === 0) return [];
  const db = getDb();
  const allLines = await db.query<OrderLineRow>(
    'SELECT * FROM order_lines ORDER BY sort_order ASC, id ASC',
  );
  const byOrder = new Map<string, OrderLine[]>();
  for (const l of allLines) {
    const list = byOrder.get(l.order_id) ?? [];
    list.push({
      productId: l.product_id,
      variantId: l.variant_id,
      name: l.name,
      size: l.size,
      color: l.color,
      image: safeJsonParse(l.image_json, { url: '', alt: l.name }),
      quantity: Number(l.quantity),
      unitPrice: usd(Number(l.unit_price_cents)),
    });
    byOrder.set(l.order_id, list);
  }
  return rows.map((r) => mapOrder(r, byOrder.get(r.id) ?? []));
}

export class DomainError extends Error {
  status: number;
  code: string;
  fields?: Record<string, string>;

  constructor(status: number, code: string, message: string, fields?: Record<string, string>) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export const commerceRepo = {
  async getStoreSettings(): Promise<StoreSettings> {
    await ensureSchema();
    const db = getDb();
    const row = await db.first<SettingsRow>(
      `SELECT * FROM store_settings WHERE id = 'store' LIMIT 1`,
    );
    if (!row) return { ...DEFAULT_SETTINGS };
    return {
      storeName: row.store_name,
      supportEmail: row.support_email,
      currency: 'USD',
      freeShippingThreshold: usd(Number(row.free_shipping_threshold_cents)),
      taxRate: Number(row.tax_rate),
      lowStockThreshold: Number(row.low_stock_threshold),
      maintenanceMode: Boolean(row.maintenance_mode),
    };
  },

  async updateStoreSettings(patch: Partial<StoreSettings>): Promise<StoreSettings> {
    await ensureSchema();
    const db = getDb();
    const current = await this.getStoreSettings();
    const next: StoreSettings = {
      ...DEFAULT_SETTINGS,
      ...current,
      ...patch,
      currency: 'USD',
    };
    const now = new Date().toISOString();
    await db.execute(
      `INSERT INTO store_settings (
        id, store_name, support_email, currency, free_shipping_threshold_cents,
        tax_rate, low_stock_threshold, maintenance_mode, updated_at
      ) VALUES ('store', ?, ?, 'USD', ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        store_name = excluded.store_name,
        support_email = excluded.support_email,
        free_shipping_threshold_cents = excluded.free_shipping_threshold_cents,
        tax_rate = excluded.tax_rate,
        low_stock_threshold = excluded.low_stock_threshold,
        maintenance_mode = excluded.maintenance_mode,
        updated_at = excluded.updated_at`,
      [
        next.storeName.trim().slice(0, 120) || DEFAULT_SETTINGS.storeName,
        next.supportEmail.trim().slice(0, 254) || DEFAULT_SETTINGS.supportEmail,
        Math.max(0, Math.round(next.freeShippingThreshold.amount)),
        Math.max(0, Math.min(1, Number(next.taxRate) || 0)),
        Math.max(0, Math.floor(Number(next.lowStockThreshold) || 0)),
        next.maintenanceMode ? 1 : 0,
        now,
      ],
    );
    return this.getStoreSettings();
  },

  async listDiscounts(): Promise<Discount[]> {
    await ensureSchema();
    const db = getDb();
    const rows = await db.query<DiscountRow>('SELECT * FROM discounts ORDER BY created_at DESC');
    return rows.map(mapDiscount);
  },

  async getDiscountByCode(code?: string): Promise<Discount | undefined> {
    if (!code) return undefined;
    const normalized = code.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,24}$/.test(normalized)) return undefined;
    await ensureSchema();
    const db = getDb();
    const row = await db.first<DiscountRow>(
      'SELECT * FROM discounts WHERE code = ? LIMIT 1',
      [normalized],
    );
    return row ? mapDiscount(row) : undefined;
  },

  async upsertDiscount(d: Discount): Promise<Discount> {
    await ensureSchema();
    const db = getDb();
    const code = d.code.trim().toUpperCase();
    const now = new Date().toISOString();
    await db.execute(
      `INSERT INTO discounts (
        id, code, type, value, min_subtotal_cents, usage_limit, usage_count,
        starts_at, ends_at, active, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        code = excluded.code,
        type = excluded.type,
        value = excluded.value,
        min_subtotal_cents = excluded.min_subtotal_cents,
        usage_limit = excluded.usage_limit,
        usage_count = excluded.usage_count,
        starts_at = excluded.starts_at,
        ends_at = excluded.ends_at,
        active = excluded.active`,
      [
        d.id || code,
        code,
        d.type,
        Math.round(d.value),
        d.minSubtotal ? Math.round(d.minSubtotal.amount) : null,
        d.usageLimit ?? null,
        d.usageCount ?? 0,
        d.startsAt || now,
        d.endsAt ?? null,
        d.active ? 1 : 0,
        now,
      ],
    );
    return (await this.getDiscountByCode(code))!;
  },

  async createDiscount(input: Omit<Discount, 'id' | 'usageCount'>): Promise<Discount> {
    const code = input.code.trim().toUpperCase();
    return this.upsertDiscount({
      ...input,
      id: code,
      code,
      value: Math.round(input.value),
      usageCount: 0,
    });
  },

  async updateDiscount(id: string, patch: Partial<Discount>): Promise<Discount | null> {
    await ensureSchema();
    const db = getDb();
    const row = await db.first<DiscountRow>(
      'SELECT * FROM discounts WHERE id = ? OR code = ? LIMIT 1',
      [id, id.toUpperCase()],
    );
    if (!row) return null;
    const current = mapDiscount(row);
    return this.upsertDiscount({
      ...current,
      ...patch,
      id: current.id,
      code: (patch.code ?? current.code).trim().toUpperCase(),
    });
  },

  async deleteDiscount(id: string): Promise<boolean> {
    await ensureSchema();
    const db = getDb();
    const res = await db.execute('DELETE FROM discounts WHERE id = ? OR code = ?', [id, id.toUpperCase()]);
    return res.changes > 0;
  },

  async hydrateCartForUser(userId: string): Promise<Cart> {
    await ensureSchema();
    const db = getDb();
    const [cartMeta, rawItems, settings] = await Promise.all([
      db.first<{ user_id: string; discount_code: string | null }>(
        'SELECT user_id, discount_code FROM carts WHERE user_id = ? LIMIT 1',
        [userId],
      ),
      db.query<{ id: string; product_id: string; variant_id: string; quantity: number }>(
        'SELECT id, product_id, variant_id, quantity FROM cart_items WHERE user_id = ? ORDER BY created_at ASC',
        [userId],
      ),
      this.getStoreSettings(),
    ]);

    const discount = await this.getDiscountByCode(cartMeta?.discount_code ?? undefined);
    const items: CartItem[] = [];

    if (rawItems.length > 0) {
      const activeProducts = (await catalogRepo.listProducts({ pageSize: 200 }, false)).items;
      const lookup = new Map<string, { product: (typeof activeProducts)[number]; variantIdx: number }>();
      for (const p of activeProducts) {
        p.variants.forEach((v, idx) => lookup.set(v.id, { product: p, variantIdx: idx }));
      }

      for (const row of rawItems) {
        const hit = lookup.get(row.variant_id);
        if (!hit) continue;
        const v = hit.product.variants[hit.variantIdx];
        if (v.stock <= 0) continue;
        items.push({
          id: row.id,
          productId: hit.product.id,
          variantId: v.id,
          slug: hit.product.slug,
          name: hit.product.name,
          size: v.size,
          color: v.color,
          image: hit.product.images[0] ?? { url: '', alt: hit.product.name },
          unitPrice: v.price ?? hit.product.price,
          quantity: Math.max(1, Math.min(Number(row.quantity), v.stock)),
          maxQuantity: v.stock,
        });
      }
    }

    const totals = computeCartTotals(items, settings, discount);
    return { id: 'active', ...totals };
  },

  async addCartItem(userId: string, variantId: string, quantity: number): Promise<Cart> {
    await ensureSchema();
    const db = getDb();
    const found = await catalogRepo.findVariantById(variantId);
    if (!found || found.product.status !== 'active') {
      throw new DomainError(404, 'variant_not_found', 'This item is no longer available.');
    }
    if (found.variant.stock <= 0) {
      throw new DomainError(409, 'out_of_stock', 'This size is currently sold out.');
    }

    const qty = Math.max(1, Math.floor(quantity || 1));
    const now = new Date().toISOString();
    await db.execute(
      `INSERT INTO carts (user_id, discount_code, updated_at) VALUES (?, NULL, ?)
       ON CONFLICT(user_id) DO UPDATE SET updated_at = excluded.updated_at`,
      [userId, now],
    );

    const existing = await db.first<{ id: string; quantity: number }>(
      'SELECT id, quantity FROM cart_items WHERE user_id = ? AND variant_id = ? LIMIT 1',
      [userId, variantId],
    );

    if (existing) {
      const nextQty = Math.min(99, found.variant.stock, Number(existing.quantity) + qty);
      await db.execute('UPDATE cart_items SET quantity = ? WHERE id = ?', [nextQty, existing.id]);
    } else {
      const nextQty = Math.min(99, found.variant.stock, qty);
      await db.execute(
        `INSERT INTO cart_items (id, user_id, product_id, variant_id, quantity, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [makeId('ci'), userId, found.product.id, variantId, nextQty, now],
      );
    }

    return this.hydrateCartForUser(userId);
  },

  async updateCartItem(userId: string, itemId: string, quantity: number): Promise<Cart> {
    await ensureSchema();
    const db = getDb();
    if (quantity <= 0) {
      await db.execute('DELETE FROM cart_items WHERE id = ? AND user_id = ?', [itemId, userId]);
    } else {
      const existing = await db.first<{ variant_id: string }>(
        'SELECT variant_id FROM cart_items WHERE id = ? AND user_id = ? LIMIT 1',
        [itemId, userId],
      );
      if (existing) {
        const hit = await catalogRepo.findVariantById(existing.variant_id);
        const maxStock = hit ? hit.variant.stock : 99;
        const clamped = Math.max(1, Math.min(99, maxStock, Math.floor(quantity)));
        await db.execute('UPDATE cart_items SET quantity = ? WHERE id = ? AND user_id = ?', [
          clamped,
          itemId,
          userId,
        ]);
      }
    }
    await db.execute(
      `UPDATE carts SET updated_at = ? WHERE user_id = ?`,
      [new Date().toISOString(), userId],
    );
    return this.hydrateCartForUser(userId);
  },

  async removeCartItem(userId: string, itemId: string): Promise<Cart> {
    await ensureSchema();
    const db = getDb();
    await db.execute('DELETE FROM cart_items WHERE id = ? AND user_id = ?', [itemId, userId]);
    return this.hydrateCartForUser(userId);
  },

  async applyCartDiscount(userId: string, code: string): Promise<Cart> {
    await ensureSchema();
    const db = getDb();
    const normalized = code.trim().toUpperCase();
    const discount = await this.getDiscountByCode(normalized);
    if (!discount || !discount.active) {
      throw new DomainError(404, 'invalid_discount', 'This code is not valid.');
    }
    const now = Date.now();
    if (discount.endsAt && now > Date.parse(discount.endsAt)) {
      throw new DomainError(404, 'invalid_discount', 'This discount code has expired.');
    }
    if (discount.usageLimit && discount.usageCount >= discount.usageLimit) {
      throw new DomainError(404, 'invalid_discount', 'This discount code has reached its usage limit.');
    }

    const currentCart = await this.hydrateCartForUser(userId);
    if (discount.minSubtotal && currentCart.subtotal.amount < discount.minSubtotal.amount) {
      throw new DomainError(
        422,
        'discount_min_not_met',
        `This code requires a minimum spend of $${(discount.minSubtotal.amount / 100).toFixed(0)}.`,
      );
    }

    await db.execute(
      `INSERT INTO carts (user_id, discount_code, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET discount_code = excluded.discount_code, updated_at = excluded.updated_at`,
      [userId, normalized, new Date().toISOString()],
    );
    return this.hydrateCartForUser(userId);
  },

  async removeCartDiscount(userId: string): Promise<Cart> {
    await ensureSchema();
    const db = getDb();
    await db.execute('UPDATE carts SET discount_code = NULL, updated_at = ? WHERE user_id = ?', [
      new Date().toISOString(),
      userId,
    ]);
    return this.hydrateCartForUser(userId);
  },

  async clearCart(userId: string): Promise<Cart> {
    await ensureSchema();
    const db = getDb();
    await db.execute('DELETE FROM cart_items WHERE user_id = ?', [userId]);
    await db.execute('UPDATE carts SET discount_code = NULL, updated_at = ? WHERE user_id = ?', [
      new Date().toISOString(),
      userId,
    ]);
    return this.hydrateCartForUser(userId);
  },

  async mergeGuestCart(
    userId: string,
    items: Array<{ variantId: string; quantity: number }>,
    discountCode?: string,
  ): Promise<Cart> {
    for (const item of items.slice(0, 50)) {
      if (!item.variantId || typeof item.quantity !== 'number' || item.quantity <= 0) continue;
      try {
        await this.addCartItem(userId, item.variantId, item.quantity);
      } catch {
        /* ignore unavailable/out-of-stock guest items during login merge */
      }
    }
    if (discountCode) {
      try {
        await this.applyCartDiscount(userId, discountCode);
      } catch {
        /* ignore invalid guest discount */
      }
    }
    return this.hydrateCartForUser(userId);
  },

  async createOrderFromCart(
    userId: string,
    req: {
      email: string;
      shippingAddress: Address;
      billingAddress: Address;
      shippingMethodId: string;
    },
  ): Promise<Order> {
    await ensureSchema();
    const db = getDb();

    const cart = await this.hydrateCartForUser(userId);
    if (cart.items.length === 0) {
      throw new DomainError(422, 'empty_cart', 'Your bag is empty.');
    }

    const method = shippingTable(req.shippingAddress.country).find(
      (m) => m.id === req.shippingMethodId,
    );
    if (!method) {
      throw new DomainError(422, 'invalid_shipping_method', 'Please choose a delivery method.');
    }

    const rawCartItems = await db.query<{ product_id: string; variant_id: string; quantity: number }>(
      'SELECT product_id, variant_id, quantity FROM cart_items WHERE user_id = ?',
      [userId],
    );
    if (rawCartItems.length === 0) {
      throw new DomainError(422, 'empty_cart', 'Your bag is empty.');
    }

    const verifiedItems: CartItem[] = [];
    for (const item of rawCartItems) {
      const hit = await catalogRepo.findVariantById(item.variant_id);
      if (!hit || hit.product.status !== 'active') {
        throw new DomainError(409, 'out_of_stock', 'One or more items in your bag are no longer available.');
      }
      if (hit.variant.stock < item.quantity) {
        throw new DomainError(
          409,
          'out_of_stock',
          `${hit.product.name} (${hit.variant.size}) does not have enough stock available.`,
        );
      }
      const primaryImage = hit.product.images?.[0];
      verifiedItems.push({
        id: makeId('ci'),
        productId: hit.product.id,
        variantId: hit.variant.id,
        slug: hit.product.slug,
        name: (hit.product.name || 'Item').slice(0, 160),
        size: (hit.variant.size || 'OS').slice(0, 40),
        color: (hit.variant.color || 'Default').slice(0, 40),
        image: {
          url: String(primaryImage?.url ?? '').slice(0, 8192),
          alt: String(primaryImage?.alt ?? hit.product.name ?? '').slice(0, 300),
        },
        unitPrice: usd((hit.variant.price ?? hit.product.price).amount),
        quantity: Math.max(1, Math.min(99, Math.floor(item.quantity))),
        maxQuantity: hit.variant.stock,
      });
    }

    const settings = await this.getStoreSettings();
    const discount = await this.getDiscountByCode(cart.discountCode);
    const totals = computeCartTotals(verifiedItems, settings, discount, method.price.amount);

    const orderId = makeId('o');
    const orderNumber = `EV-${String(Math.floor(10000 + Math.random() * 89999))}`;
    const now = new Date().toISOString();

    const newOrder: Order = {
      id: orderId,
      number: orderNumber,
      customerId: userId,
      email: req.email.trim().toLowerCase().slice(0, 254),
      status: 'pending',
      paymentStatus: 'unpaid',
      lines: verifiedItems.slice(0, 50).map((i) => ({
        productId: i.productId,
        variantId: i.variantId,
        name: i.name,
        size: i.size,
        color: i.color,
        image: i.image,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
      })),
      shippingAddress: req.shippingAddress,
      billingAddress: req.billingAddress,
      shippingMethod: (method.name || 'Standard').slice(0, 100),
      subtotal: totals.subtotal,
      discount: totals.discount,
      shipping: totals.shipping,
      tax: totals.tax,
      total: totals.total,
      placedAt: now,
    };

    await this.upsertOrder(newOrder, totals.discountCode);
    await this.clearCart(userId);
    return newOrder;
  },

  async upsertOrder(order: Order, discountCode?: string): Promise<Order> {
    await ensureSchema();
    const db = getDb();
    const now = new Date().toISOString();

    await db.execute(
      `INSERT INTO orders (
        id, number, customer_id, email, status, payment_status,
        shipping_address_json, billing_address_json, shipping_method, discount_code,
        subtotal_cents, discount_cents, shipping_cents, tax_cents, total_cents,
        tracking_number, placed_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        payment_status = excluded.payment_status,
        tracking_number = excluded.tracking_number,
        updated_at = excluded.updated_at`,
      [
        order.id,
        order.number,
        order.customerId ?? null,
        order.email.toLowerCase(),
        order.status,
        order.paymentStatus,
        JSON.stringify(order.shippingAddress),
        JSON.stringify(order.billingAddress),
        order.shippingMethod,
        discountCode ?? null,
        Math.round(order.subtotal.amount),
        Math.round(order.discount.amount),
        Math.round(order.shipping.amount),
        Math.round(order.tax.amount),
        Math.round(order.total.amount),
        order.trackingNumber ?? null,
        order.placedAt || now,
        now,
      ],
    );

    const existingLines = await db.first<{ cnt: number }>(
      'SELECT COUNT(*) AS cnt FROM order_lines WHERE order_id = ?',
      [order.id],
    );
    if (Number(existingLines?.cnt ?? 0) === 0) {
      for (let i = 0; i < order.lines.length; i++) {
        const l = order.lines[i];
        await db.execute(
          `INSERT INTO order_lines (
            id, order_id, product_id, variant_id, name, size, color,
            image_json, quantity, unit_price_cents, sort_order
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            makeId('ol'),
            order.id,
            l.productId,
            l.variantId,
            l.name,
            l.size,
            l.color,
            JSON.stringify(l.image ?? { url: '', alt: l.name }),
            Math.max(1, Math.floor(l.quantity)),
            Math.round(l.unitPrice.amount),
            i,
          ],
        );
      }
    }

    return (await this.getOrderById(order.id))!;
  },

  async getOrderById(id: string): Promise<Order | null> {
    await ensureSchema();
    const db = getDb();
    const row = await db.first<OrderRow>('SELECT * FROM orders WHERE id = ? LIMIT 1', [id]);
    if (!row) return null;
    const [hydrated] = await hydrateOrders([row]);
    return hydrated ?? null;
  },

  async listOrdersByCustomer(uid: string): Promise<Order[]> {
    await ensureSchema();
    const db = getDb();
    const rows = await db.query<OrderRow>(
      'SELECT * FROM orders WHERE customer_id = ? ORDER BY placed_at DESC LIMIT 100',
      [uid],
    );
    return hydrateOrders(rows);
  },

  async listAllOrders(params: {
    status?: OrderStatus;
    q?: string;
    page?: number;
    pageSize?: number;
  } = {}): Promise<Paginated<Order>> {
    await ensureSchema();
    const db = getDb();
    const rows = await db.query<OrderRow>('SELECT * FROM orders ORDER BY placed_at DESC LIMIT 500');
    let list = await hydrateOrders(rows);

    if (params.status) {
      list = list.filter((o) => o.status === params.status);
    }
    if (params.q) {
      const term = params.q.trim().toLowerCase();
      list = list.filter(
        (o) => o.number.toLowerCase().includes(term) || o.email.toLowerCase().includes(term),
      );
    }

    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.max(1, Math.min(200, params.pageSize ?? 50));
    return {
      items: list.slice((page - 1) * pageSize, page * pageSize),
      total: list.length,
      page,
      pageSize,
    };
  },

  async updateOrderStatus(
    id: string,
    status: OrderStatus,
    trackingNumber?: string,
  ): Promise<Order | null> {
    await ensureSchema();
    const db = getDb();
    const existing = await this.getOrderById(id);
    if (!existing) return null;

    if (
      existing.paymentStatus !== 'paid' &&
      ['paid', 'processing', 'shipped', 'delivered', 'refunded'].includes(status)
    ) {
      throw new DomainError(
        422,
        'order_unpaid',
        'Unpaid orders cannot be marked paid, fulfilled, or refunded without verified payment.',
      );
    }

    const nextPaymentStatus: PaymentStatus =
      status === 'refunded' ? 'refunded' : existing.paymentStatus;
    const nextTracking = trackingNumber !== undefined ? trackingNumber : existing.trackingNumber;

    await db.execute(
      `UPDATE orders SET status = ?, payment_status = ?, tracking_number = ?, updated_at = ? WHERE id = ?`,
      [status, nextPaymentStatus, nextTracking ?? null, new Date().toISOString(), id],
    );
    return this.getOrderById(id);
  },

  async finalizeOrderPaymentFromWebhook(input: {
    orderId: string;
    paymentStatus: PaymentStatus;
    orderStatus: OrderStatus;
  }): Promise<void> {
    await ensureSchema();
    const db = getDb();
    const existingRow = await db.first<OrderRow>('SELECT * FROM orders WHERE id = ? LIMIT 1', [
      input.orderId,
    ]);
    if (!existingRow) return;

    const wasPaid = existingRow.payment_status === 'paid';
    const now = new Date().toISOString();

    await db.execute(
      `UPDATE orders SET payment_status = ?, status = ?, updated_at = ? WHERE id = ?`,
      [input.paymentStatus, input.orderStatus, now, input.orderId],
    );

    if (!wasPaid && input.paymentStatus === 'paid') {
      const lines = await db.query<OrderLineRow>(
        'SELECT * FROM order_lines WHERE order_id = ?',
        [input.orderId],
      );
      for (const line of lines) {
        const variantRow = await db.first<{ stock: number; sku: string }>(
          'SELECT stock, sku FROM product_variants WHERE id = ? LIMIT 1',
          [line.variant_id],
        );
        if (variantRow) {
          const prevStock = Number(variantRow.stock);
          const dec = Math.max(0, Math.floor(line.quantity));
          const nextStock = Math.max(0, prevStock - dec);
          await db.execute(
            `UPDATE product_variants
             SET stock = CASE WHEN stock >= ? THEN stock - ? ELSE 0 END
             WHERE id = ?`,
            [dec, dec, line.variant_id],
          );
          await db.execute(
            `INSERT INTO inventory_audits (
              id, variant_id, product_id, sku, previous_stock, new_stock, actor_uid, actor_email, reason, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              makeId('aud'),
              line.variant_id,
              line.product_id,
              variantRow.sku,
              prevStock,
              nextStock,
              'system-webhook',
              null,
              `Order ${existingRow.number} payment confirmed`,
              now,
            ],
          );
        }
      }

      if (existingRow.customer_id) {
        await db.execute(
          `UPDATE users
           SET orders_count = orders_count + 1,
               total_spent_cents = total_spent_cents + ?,
               updated_at = ?
           WHERE id = ?`,
          [Number(existingRow.total_cents), now, existingRow.customer_id],
        );
      }

      if (existingRow.discount_code) {
        await db.execute(
          `UPDATE discounts SET usage_count = usage_count + 1 WHERE code = ?`,
          [existingRow.discount_code],
        );
      }
    }
  },

  async getAnalyticsSummary(range: { from: string; to: string }): Promise<AnalyticsSummary> {
    await ensureSchema();
    const db = getDb();
    const [paidRows, newCustomers] = await Promise.all([
      db.query<OrderRow>(
        `SELECT * FROM orders WHERE payment_status = 'paid' ORDER BY placed_at DESC LIMIT 500`,
      ),
      usersRepo.countCustomers(),
    ]);

    const paidOrders = await hydrateOrders(paidRows);
    const revenue = paidOrders.reduce((s, o) => s + o.total.amount, 0);

    const days = 30;
    const series = Array.from({ length: days }, (_, i) => {
      const d = new Date(range.to);
      d.setDate(d.getDate() - (days - 1 - i));
      const isoDate = d.toISOString().slice(0, 10);
      const dayOrders = paidOrders.filter((x) => x.placedAt.slice(0, 10) === isoDate);
      return {
        date: isoDate,
        revenue: dayOrders.reduce((s, x) => s + x.total.amount, 0),
        orders: dayOrders.length,
      };
    });

    const productMap = new Map<string, { name: string; units: number; revenue: number }>();
    for (const o of paidOrders) {
      for (const l of o.lines) {
        const entry = productMap.get(l.productId) ?? { name: l.name, units: 0, revenue: 0 };
        entry.units += l.quantity;
        entry.revenue += l.unitPrice.amount * l.quantity;
        productMap.set(l.productId, entry);
      }
    }

    return {
      range,
      revenue: usd(revenue),
      orders: paidOrders.length,
      averageOrderValue: usd(paidOrders.length ? Math.round(revenue / paidOrders.length) : 0),
      newCustomers,
      conversionRate: 0,
      revenueSeries: series,
      topProducts: [...productMap.entries()]
        .map(([productId, v]) => ({
          productId,
          name: v.name,
          units: v.units,
          revenue: usd(v.revenue),
        }))
        .sort((a, b) => b.revenue.amount - a.revenue.amount)
        .slice(0, 5),
      channels: [],
    };
  },

  async saveContactMessage(msg: {
    name: string;
    email: string;
    topic: string;
    message: string;
  }): Promise<void> {
    await ensureSchema();
    const db = getDb();
    await db.execute(
      `INSERT INTO contact_messages (id, name, email, topic, message, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      [makeId('msg'), msg.name, msg.email.toLowerCase(), msg.topic, msg.message, new Date().toISOString()],
    );
  },

  async subscribeNewsletter(email: string): Promise<void> {
    await ensureSchema();
    const db = getDb();
    await db.execute(
      `INSERT INTO newsletter_subscribers (email, subscribed_at) VALUES (?, ?)
       ON CONFLICT(email) DO UPDATE SET subscribed_at = excluded.subscribed_at`,
      [email.toLowerCase(), new Date().toISOString()],
    );
  },
};
