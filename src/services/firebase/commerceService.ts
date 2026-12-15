import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '@/lib/firebase';
import { ApiError } from '@/services/api/http';
import type {
  AnalyticsService,
  CartService,
  ContactService,
  CustomerService,
  DiscountService,
  InventoryService,
  OrderService,
  PaymentService,
  SettingsService,
} from '@/services/interfaces';
import type {
  AnalyticsSummary,
  Cart,
  CartItem,
  Customer,
  Discount,
  InventoryItem,
  Order,
  OrderStatus,
  PaymentSession,
  Product,
  StoreSettings,
} from '@/types/models';
import {
  apiRequest,
  computeCartTotals,
  DEFAULT_SETTINGS,
  getStoreSettings,
  makeId,
  paginate,
  shippingTable,
  stripUndefined,
  usd,
} from './helpers';

const GUEST_CART_KEY = 'ev.guest.cart';

interface StoredCart {
  id: string;
  userId?: string;
  items: CartItem[];
  discountCode?: string;
  updatedAt: string;
}

function readGuestCart(): StoredCart {
  try {
    const raw = localStorage.getItem(GUEST_CART_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StoredCart;
      if (Array.isArray(parsed.items)) return parsed;
    }
  } catch {
    /* ignore */
  }
  return { id: 'cart-guest', items: [], updatedAt: new Date().toISOString() };
}

function writeGuestCart(cart: StoredCart): void {
  try {
    localStorage.setItem(GUEST_CART_KEY, JSON.stringify(cart));
  } catch {
    /* ignore */
  }
}

async function loadStoredCart(): Promise<StoredCart> {
  const uid = auth.currentUser?.uid;
  if (!uid) return readGuestCart();
  const path = `users/${uid}/cart/active`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'cart', 'active'));
    if (snap.exists()) return snap.data() as StoredCart;
    return { id: 'active', userId: uid, items: [], updatedAt: new Date().toISOString() };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

async function saveStoredCart(cart: StoredCart): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    writeGuestCart(cart);
    return;
  }
  const path = `users/${uid}/cart/active`;
  const payload = stripUndefined({
    id: 'active',
    userId: uid,
    items: cart.items.slice(0, 50),
    discountCode: cart.discountCode,
    updatedAt: new Date().toISOString(),
  });
  try {
    await setDoc(doc(db, 'users', uid, 'cart', 'active'), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

async function fetchActiveProducts(): Promise<Product[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'products'), where('status', '==', 'active'), limit(200)),
    );
    return snap.docs.map((d) => d.data() as Product);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'products');
  }
}

async function fetchDiscountByCode(code?: string): Promise<Discount | undefined> {
  if (!code) return undefined;
  const normalized = code.trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,24}$/.test(normalized)) return undefined;
  try {
    const snap = await getDoc(doc(db, 'discounts', normalized));
    return snap.exists() ? (snap.data() as Discount) : undefined;
  } catch {
    return undefined;
  }
}

async function hydrateCart(stored: StoredCart): Promise<Cart> {
  const [products, settings, discount] = await Promise.all([
    stored.items.length > 0 ? fetchActiveProducts() : Promise.resolve([]),
    getStoreSettings(),
    fetchDiscountByCode(stored.discountCode),
  ]);

  const variantLookup = new Map<string, { product: Product; idx: number }>();
  for (const p of products) {
    p.variants.forEach((v, idx) => variantLookup.set(v.id, { product: p, idx }));
  }

  const hydratedItems: CartItem[] = [];
  for (const item of stored.items) {
    const hit = variantLookup.get(item.variantId);
    if (!hit) continue;
    const variant = hit.product.variants[hit.idx];
    if (variant.stock <= 0) continue;
    const clampedQty = Math.max(1, Math.min(item.quantity, variant.stock));
    hydratedItems.push({
      id: item.id,
      productId: hit.product.id,
      variantId: variant.id,
      slug: hit.product.slug,
      name: hit.product.name,
      size: variant.size,
      color: variant.color,
      image: hit.product.images[0] ?? { url: '', alt: hit.product.name },
      unitPrice: variant.price ?? hit.product.price,
      quantity: clampedQty,
      maxQuantity: variant.stock,
    });
  }

  const totals = computeCartTotals(hydratedItems, settings, discount);
  return {
    id: stored.id,
    ...totals,
  };
}

export const firebaseCartService: CartService = {
  async get() {
    const stored = await loadStoredCart();
    return hydrateCart(stored);
  },

  async addItem(variantId, quantity) {
    const qty = Math.max(1, Math.floor(quantity || 1));
    const products = await fetchActiveProducts();
    let matchedProduct: Product | undefined;
    let matchedVariantIndex = -1;

    for (const p of products) {
      const idx = p.variants.findIndex((v) => v.id === variantId);
      if (idx >= 0) {
        matchedProduct = p;
        matchedVariantIndex = idx;
        break;
      }
    }

    if (!matchedProduct || matchedVariantIndex < 0) {
      throw new ApiError(404, { code: 'variant_not_found', message: 'This item is no longer available.' });
    }
    const v = matchedProduct.variants[matchedVariantIndex];
    if (v.stock <= 0) {
      throw new ApiError(409, { code: 'out_of_stock', message: 'This size is currently sold out.' });
    }

    const stored = await loadStoredCart();
    const existing = stored.items.find((i) => i.variantId === variantId);
    if (existing) {
      existing.quantity = Math.min(existing.quantity + qty, v.stock);
      existing.maxQuantity = v.stock;
      existing.unitPrice = v.price ?? matchedProduct.price;
    } else {
      stored.items.push({
        id: makeId('ci'),
        productId: matchedProduct.id,
        variantId: v.id,
        slug: matchedProduct.slug,
        name: matchedProduct.name,
        size: v.size,
        color: v.color,
        image: matchedProduct.images[0] ?? { url: '', alt: matchedProduct.name },
        unitPrice: v.price ?? matchedProduct.price,
        quantity: Math.min(qty, v.stock),
        maxQuantity: v.stock,
      });
    }

    await saveStoredCart(stored);
    return hydrateCart(stored);
  },

  async updateItem(itemId, quantity) {
    const stored = await loadStoredCart();
    const item = stored.items.find((i) => i.id === itemId);
    if (item) {
      if (quantity <= 0) {
        stored.items = stored.items.filter((i) => i.id !== itemId);
      } else {
        item.quantity = Math.floor(quantity);
      }
      await saveStoredCart(stored);
    }
    return hydrateCart(stored);
  },

  async removeItem(itemId) {
    const stored = await loadStoredCart();
    stored.items = stored.items.filter((i) => i.id !== itemId);
    await saveStoredCart(stored);
    return hydrateCart(stored);
  },

  async applyDiscount(code) {
    const normalized = code.trim().toUpperCase();
    const discount = await fetchDiscountByCode(normalized);
    if (!discount || !discount.active) {
      throw new ApiError(404, { code: 'invalid_discount', message: 'This code is not valid.' });
    }
    const now = Date.now();
    if (discount.endsAt && now > Date.parse(discount.endsAt)) {
      throw new ApiError(404, { code: 'invalid_discount', message: 'This discount code has expired.' });
    }
    if (discount.usageLimit && discount.usageCount >= discount.usageLimit) {
      throw new ApiError(404, { code: 'invalid_discount', message: 'This discount code has reached its usage limit.' });
    }

    const stored = await loadStoredCart();
    const currentCart = await hydrateCart({ ...stored, discountCode: undefined });
    if (discount.minSubtotal && currentCart.subtotal.amount < discount.minSubtotal.amount) {
      throw new ApiError(422, {
        code: 'discount_min_not_met',
        message: `This code requires a minimum spend of $${(discount.minSubtotal.amount / 100).toFixed(0)}.`,
      });
    }

    stored.discountCode = normalized;
    await saveStoredCart(stored);
    return hydrateCart(stored);
  },

  async removeDiscount() {
    const stored = await loadStoredCart();
    delete stored.discountCode;
    await saveStoredCart(stored);
    return hydrateCart(stored);
  },

  async shippingMethods(country) {
    return shippingTable(country);
  },

  async clear() {
    const empty: StoredCart = {
      id: auth.currentUser ? 'active' : 'cart-guest',
      userId: auth.currentUser?.uid,
      items: [],
      updatedAt: new Date().toISOString(),
    };
    await saveStoredCart(empty);
    return hydrateCart(empty);
  },
};

function sanitizeOrderAddress(addr: Order['shippingAddress']): Order['shippingAddress'] {
  const cleanId =
    typeof addr.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(addr.id.trim())
      ? addr.id.trim()
      : undefined;
  const line2 = addr.line2?.trim();
  const phone = addr.phone?.trim();
  return stripUndefined({
    ...(cleanId ? { id: cleanId } : {}),
    firstName: (addr.firstName || '').trim().slice(0, 100),
    lastName: (addr.lastName || '').trim().slice(0, 100),
    line1: (addr.line1 || '').trim().slice(0, 200),
    ...(line2 ? { line2: line2.slice(0, 200) } : {}),
    city: (addr.city || '').trim().slice(0, 100),
    region: (addr.region ?? '').trim().slice(0, 100),
    postalCode: (addr.postalCode || '').trim().slice(0, 32),
    country: (addr.country || 'US').trim().toUpperCase().slice(0, 2),
    ...(phone ? { phone: phone.slice(0, 40) } : {}),
  });
}

export const firebaseOrderService: OrderService = {
  async createFromCart(req) {
    const fbUser = auth.currentUser;
    if (!fbUser) {
      throw new ApiError(401, {
        code: 'unauthenticated',
        message: 'Please sign in or create an account to place your order.',
      });
    }

    const storedCart = await loadStoredCart();
    if (storedCart.items.length === 0) {
      throw new ApiError(422, { code: 'empty_cart', message: 'Your bag is empty.' });
    }

    const method = shippingTable(req.shippingAddress.country).find(
      (m) => m.id === req.shippingMethodId,
    );
    if (!method) {
      throw new ApiError(422, {
        code: 'invalid_shipping_method',
        message: 'Please choose a delivery method.',
      });
    }

    const settings = await getStoreSettings();
    const discount = await fetchDiscountByCode(storedCart.discountCode);
    const orderId = makeId('o');
    const orderNumber = `EV-${String(Math.floor(10000 + Math.random() * 89999))}`;

    const distinctProductIds = [...new Set(storedCart.items.map((i) => i.productId))];
    const productDocs = new Map<string, Product>();

    for (const pid of distinctProductIds) {
      let snap;
      try {
        snap = await getDoc(doc(db, 'products', pid));
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `products/${pid}`);
      }
      if (!snap.exists()) {
        throw new ApiError(409, {
          code: 'out_of_stock',
          message: 'One or more items in your bag are no longer available.',
        });
      }
      const prod = snap.data() as Product;
      if (prod.status !== 'active') {
        throw new ApiError(409, {
          code: 'out_of_stock',
          message: `${prod.name} is no longer available.`,
        });
      }
      productDocs.set(pid, prod);
    }

    const verifiedItems: CartItem[] = [];
    for (const item of storedCart.items) {
      const prod = productDocs.get(item.productId);
      const variant = prod?.variants.find((v) => v.id === item.variantId);
      if (!prod || !variant || variant.stock < item.quantity) {
        throw new ApiError(409, {
          code: 'out_of_stock',
          message: `${item.name} (${item.size}) does not have enough stock available.`,
        });
      }
      const primaryImage = prod.images?.[0];
      verifiedItems.push({
        id: item.id,
        productId: prod.id,
        variantId: variant.id,
        slug: prod.slug,
        name: (prod.name || 'Item').slice(0, 160),
        size: (variant.size || 'OS').slice(0, 40),
        color: (variant.color || 'Default').slice(0, 40),
        image: {
          url: String(primaryImage?.url ?? '').slice(0, 8192),
          alt: String(primaryImage?.alt ?? prod.name ?? '').slice(0, 300),
        },
        unitPrice: usd((variant.price ?? prod.price).amount),
        quantity: Math.max(1, Math.min(99, Math.floor(item.quantity))),
        maxQuantity: variant.stock,
      });
    }

    const totals = computeCartTotals(verifiedItems, settings, discount, method.price.amount);
    const cleanShipping = sanitizeOrderAddress(req.shippingAddress);
    const cleanBilling = sanitizeOrderAddress(req.billingAddress);

    const newOrder: Order = stripUndefined({
      id: orderId,
      number: orderNumber,
      customerId: fbUser.uid,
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
      shippingAddress: cleanShipping,
      billingAddress: cleanBilling,
      shippingMethod: (method.name || 'Standard').slice(0, 100),
      subtotal: totals.subtotal,
      discount: totals.discount,
      shipping: totals.shipping,
      tax: totals.tax,
      total: totals.total,
      placedAt: new Date().toISOString(),
    });

    try {
      await setDoc(doc(db, 'orders', orderId), newOrder);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.CREATE, `orders/${orderId}`);
    }

    const cartRef = doc(db, 'users', fbUser.uid, 'cart', 'active');
    try {
      await setDoc(cartRef, {
        id: 'active',
        userId: fbUser.uid,
        items: [],
        updatedAt: new Date().toISOString(),
      });
    } catch {
      try {
        await deleteDoc(cartRef);
      } catch {
        /* non-fatal cart clear after order creation */
      }
    }

    return newOrder;
  },

  async getMine(id) {
    try {
      const snap = await getDoc(doc(db, 'orders', id));
      if (!snap.exists()) {
        throw new ApiError(404, { code: 'not_found', message: 'Order not found.' });
      }
      const order = snap.data() as Order;
      try {
        const srv = await apiRequest<Pick<Order, 'id' | 'paymentStatus' | 'status'>>(
          'GET',
          `/orders/${encodeURIComponent(id)}/payment-status`,
          { requireAuthToken: true },
        );
        if (srv.paymentStatus !== 'unpaid') {
          return { ...order, paymentStatus: srv.paymentStatus, status: srv.status };
        }
      } catch {
        /* fallback to Firestore doc state */
      }
      return order;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.GET, `orders/${id}`);
    }
  },

  async listMine() {
    const uid = auth.currentUser?.uid;
    if (!uid) {
      throw new ApiError(401, { code: 'unauthenticated', message: 'Please sign in to continue.' });
    }
    try {
      const snap = await getDocs(
        query(collection(db, 'orders'), where('customerId', '==', uid), limit(50)),
      );
      return snap.docs
        .map((d) => d.data() as Order)
        .sort((a, b) => b.placedAt.localeCompare(a.placedAt));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'orders');
    }
  },

  async listAll(p = {}) {
    try {
      const snap = await getDocs(query(collection(db, 'orders'), limit(200)));
      let list = snap.docs
        .map((d) => d.data() as Order)
        .sort((a, b) => b.placedAt.localeCompare(a.placedAt));
      if (p.status) list = list.filter((o) => o.status === p.status);
      if (p.q) {
        const t = p.q.toLowerCase();
        list = list.filter(
          (o) => o.number.toLowerCase().includes(t) || o.email.toLowerCase().includes(t),
        );
      }
      return paginate(list, p.page ?? 1, p.pageSize ?? 50);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'orders');
    }
  },

  async getAny(id) {
    try {
      const snap = await getDoc(doc(db, 'orders', id));
      if (!snap.exists()) {
        throw new ApiError(404, { code: 'not_found', message: 'Order not found.' });
      }
      return snap.data() as Order;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.GET, `orders/${id}`);
    }
  },

  async updateStatus(id, status: OrderStatus, trackingNumber) {
    const ref = doc(db, 'orders', id);
    try {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        throw new ApiError(404, { code: 'not_found', message: 'Order not found.' });
      }
      const existing = snap.data() as Order;

      if (
        existing.paymentStatus !== 'paid' &&
        ['paid', 'processing', 'shipped', 'delivered', 'refunded'].includes(status)
      ) {
        throw new ApiError(422, {
          code: 'order_unpaid',
          message: 'Unpaid orders cannot be marked paid, fulfilled, or refunded without verified payment.',
        });
      }

      if (status === 'refunded') {
        await apiRequest('POST', `/admin/orders/${encodeURIComponent(id)}/refund`, {
          requireAuthToken: true,
          body: {
            amountMinor: existing.total.amount,
            reason: 'Admin order refund',
          },
        });
      }

      const next: Order = stripUndefined({
        ...existing,
        status,
        paymentStatus: status === 'refunded' ? 'refunded' : existing.paymentStatus,
        trackingNumber: trackingNumber ?? existing.trackingNumber,
      });

      await setDoc(ref, next);
      return next;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.UPDATE, `orders/${id}`);
    }
  },
};

export const firebaseInventoryService: InventoryService = {
  async list(p = {}) {
    try {
      const [prodSnap, settings] = await Promise.all([
        getDocs(query(collection(db, 'products'), limit(200))),
        getStoreSettings(),
      ]);
      let rows: InventoryItem[] = prodSnap.docs.flatMap((d) => {
        const prod = d.data() as Product;
        return prod.variants.map((v) => ({
          variantId: v.id,
          productId: prod.id,
          productName: prod.name,
          sku: v.sku,
          size: v.size,
          color: v.color,
          stock: v.stock,
          lowStockThreshold: settings.lowStockThreshold,
        }));
      });
      if (p.lowStockOnly) rows = rows.filter((r) => r.stock <= r.lowStockThreshold);
      if (p.q) {
        const t = p.q.toLowerCase();
        rows = rows.filter((r) => (r.productName + r.sku).toLowerCase().includes(t));
      }
      return rows;
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'products');
    }
  },

  async adjust(variantId, stock) {
    const cleanStock = Math.max(0, Math.floor(stock));
    const settings = await getStoreSettings();
    try {
      const snap = await getDocs(query(collection(db, 'products'), limit(200)));
      const targetDoc = snap.docs.find((d) =>
        (d.data() as Product).variants.some((v) => v.id === variantId),
      );
      if (!targetDoc) {
        throw new ApiError(404, { code: 'not_found', message: 'Variant not found.' });
      }
      const prod = targetDoc.data() as Product;
      const prevVariant = prod.variants.find((v) => v.id === variantId)!;
      const nextVariants = prod.variants.map((v) =>
        v.id === variantId ? { ...v, stock: cleanStock } : v,
      );

      await setDoc(
        doc(db, 'products', prod.id),
        stripUndefined({
          ...prod,
          variants: nextVariants,
          updatedAt: new Date().toISOString(),
        }),
      );

      const auditId = makeId('aud');
      await setDoc(
        doc(db, 'inventoryAudits', auditId),
        stripUndefined({
          id: auditId,
          variantId,
          productId: prod.id,
          sku: prevVariant.sku,
          previousStock: prevVariant.stock,
          newStock: cleanStock,
          actorUid: auth.currentUser?.uid || 'admin',
          actorEmail: auth.currentUser?.email || undefined,
          reason: 'Admin manual inventory adjustment',
          createdAt: new Date().toISOString(),
        }),
      );

      return {
        variantId,
        productId: prod.id,
        productName: prod.name,
        sku: prevVariant.sku,
        size: prevVariant.size,
        color: prevVariant.color,
        stock: cleanStock,
        lowStockThreshold: settings.lowStockThreshold,
      };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.UPDATE, `products`);
    }
  },
};

export const firebasePaymentService: PaymentService = {
  async createSession(orderId: string): Promise<PaymentSession> {
    const snap = await getDoc(doc(db, 'orders', orderId));
    if (!snap.exists()) {
      throw new ApiError(404, { code: 'not_found', message: 'Order not found.' });
    }
    const order = snap.data() as Order;
    return apiRequest<PaymentSession>('POST', `/orders/${encodeURIComponent(orderId)}/payment-session`, {
      requireAuthToken: true,
      body: {
        orderNumber: order.number,
        amountMinor: order.total.amount,
        currency: order.total.currency,
        customerEmail: order.email,
        shippingAddress: order.shippingAddress,
      },
    });
  },

  async getStatus(orderId: string) {
    return apiRequest<Pick<Order, 'id' | 'paymentStatus' | 'status'>>(
      'GET',
      `/orders/${encodeURIComponent(orderId)}/payment-status`,
      { requireAuthToken: true },
    );
  },
};

export const firebaseCustomerService: CustomerService = {
  async list(p = {}) {
    try {
      const snap = await getDocs(
        query(collection(db, 'users'), where('role', '==', 'customer'), limit(200)),
      );
      let list = snap.docs.map((d) => d.data() as Customer);
      if (p.q) {
        const t = p.q.toLowerCase();
        list = list.filter((c) =>
          (c.email + c.firstName + c.lastName).toLowerCase().includes(t),
        );
      }
      return paginate(list, p.page ?? 1, p.pageSize ?? 50);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'users');
    }
  },

  async get(id) {
    try {
      const snap = await getDoc(doc(db, 'users', id));
      if (!snap.exists()) {
        throw new ApiError(404, { code: 'not_found', message: 'Customer not found.' });
      }
      return snap.data() as Customer;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.GET, `users/${id}`);
    }
  },
};

export const firebaseDiscountService: DiscountService = {
  async list() {
    try {
      const snap = await getDocs(query(collection(db, 'discounts'), limit(100)));
      return snap.docs.map((d) => d.data() as Discount);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'discounts');
    }
  },

  async create(input) {
    const code = input.code.trim().toUpperCase();
    const docData: Discount = stripUndefined({
      ...input,
      id: code,
      code,
      value: Math.round(input.value),
      usageCount: 0,
    });
    try {
      await setDoc(doc(db, 'discounts', code), docData);
      return docData;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `discounts/${code}`);
    }
  },

  async update(id, patch) {
    const ref = doc(db, 'discounts', id);
    try {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        throw new ApiError(404, { code: 'not_found', message: 'Discount not found.' });
      }
      const next = stripUndefined({ ...snap.data(), ...patch, id });
      await setDoc(ref, next);
      return next as Discount;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.UPDATE, `discounts/${id}`);
    }
  },

  async remove(id) {
    try {
      await deleteDoc(doc(db, 'discounts', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `discounts/${id}`);
    }
  },
};

export const firebaseAnalyticsService: AnalyticsService = {
  async summary(range) {
    try {
      const [ordersSnap, usersSnap] = await Promise.all([
        getDocs(query(collection(db, 'orders'), limit(200))),
        getDocs(query(collection(db, 'users'), where('role', '==', 'customer'), limit(200))),
      ]);

      const allOrders = ordersSnap.docs.map((d) => d.data() as Order);
      const paid = allOrders.filter((o) => o.paymentStatus === 'paid');
      const revenue = paid.reduce((s, o) => s + o.total.amount, 0);

      const days = 30;
      const series = Array.from({ length: days }, (_, i) => {
        const d = new Date(range.to);
        d.setDate(d.getDate() - (days - 1 - i));
        const isoDate = d.toISOString().slice(0, 10);
        const dayOrders = paid.filter((x) => x.placedAt.slice(0, 10) === isoDate);
        return {
          date: isoDate,
          revenue: dayOrders.reduce((s, x) => s + x.total.amount, 0),
          orders: dayOrders.length,
        };
      });

      const productMap = new Map<string, { name: string; units: number; revenue: number }>();
      paid.forEach((o) =>
        o.lines.forEach((l) => {
          const entry = productMap.get(l.productId) ?? { name: l.name, units: 0, revenue: 0 };
          entry.units += l.quantity;
          entry.revenue += l.unitPrice.amount * l.quantity;
          productMap.set(l.productId, entry);
        }),
      );

      const summary: AnalyticsSummary = {
        range,
        revenue: usd(revenue),
        orders: paid.length,
        averageOrderValue: usd(paid.length ? Math.round(revenue / paid.length) : 0),
        newCustomers: usersSnap.size,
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
      return summary;
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'orders');
    }
  },
};

export const firebaseSettingsService: SettingsService = {
  async get() {
    return getStoreSettings();
  },

  async update(patch: Partial<StoreSettings>) {
    const current = await getStoreSettings();
    const next: StoreSettings = stripUndefined({
      ...DEFAULT_SETTINGS,
      ...current,
      ...patch,
      currency: 'USD',
    });
    try {
      await setDoc(doc(db, 'settings', 'store'), next);
      return next;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'settings/store');
    }
  },
};

export const firebaseContactService: ContactService = {
  async send(msg) {
    await apiRequest<void>('POST', '/contact', { body: msg });
  },
  async subscribe(email) {
    await apiRequest<void>('POST', '/newsletter', { body: { email } });
  },
};
