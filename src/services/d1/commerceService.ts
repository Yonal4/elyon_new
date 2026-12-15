import { auth } from '@/lib/firebase';
import { ApiError } from '@/services/api/http';
import {
  apiRequest,
  computeCartTotals,
  DEFAULT_SETTINGS,
  makeId,
  shippingTable,
} from './helpers';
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
  Paginated,
  PaymentSession,
  Product,
  StoreSettings,
} from '@/types/models';

const GUEST_CART_KEY = 'ev.guest.cart';

interface GuestStoredCart {
  id: string;
  items: CartItem[];
  discountCode?: string;
  updatedAt: string;
}

function readGuestCart(): GuestStoredCart {
  try {
    const raw = localStorage.getItem(GUEST_CART_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as GuestStoredCart;
      if (Array.isArray(parsed.items)) return parsed;
    }
  } catch {
    /* ignore */
  }
  return { id: 'cart-guest', items: [], updatedAt: new Date().toISOString() };
}

function writeGuestCart(cart: GuestStoredCart): void {
  try {
    localStorage.setItem(GUEST_CART_KEY, JSON.stringify(cart));
  } catch {
    /* ignore */
  }
}

async function fetchActiveProductsFromApi(): Promise<Product[]> {
  const res = await apiRequest<Paginated<Product>>('GET', '/products?pageSize=200');
  return res.items;
}

async function fetchPublicSettingsFromApi(): Promise<StoreSettings> {
  try {
    return await apiRequest<StoreSettings>('GET', '/settings');
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

async function validateDiscountFromApi(code?: string): Promise<Discount | undefined> {
  if (!code) return undefined;
  try {
    return await apiRequest<Discount>('GET', `/discounts/validate?code=${encodeURIComponent(code)}`);
  } catch {
    return undefined;
  }
}

async function hydrateGuestCart(stored: GuestStoredCart): Promise<Cart> {
  const [products, settings, discount] = await Promise.all([
    stored.items.length > 0 ? fetchActiveProductsFromApi() : Promise.resolve([]),
    fetchPublicSettingsFromApi(),
    validateDiscountFromApi(stored.discountCode),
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
      quantity: Math.max(1, Math.min(item.quantity, variant.stock)),
      maxQuantity: variant.stock,
    });
  }

  const totals = computeCartTotals(hydratedItems, settings, discount);
  return { id: stored.id, ...totals };
}

export const d1CartService: CartService = {
  async get() {
    if (auth.currentUser) {
      return apiRequest<Cart>('GET', '/cart', { requireAuthToken: true });
    }
    return hydrateGuestCart(readGuestCart());
  },

  async addItem(variantId, quantity) {
    if (auth.currentUser) {
      return apiRequest<Cart>('POST', '/cart/items', {
        body: { variantId, quantity },
        requireAuthToken: true,
      });
    }

    const qty = Math.max(1, Math.floor(quantity || 1));
    const products = await fetchActiveProductsFromApi();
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

    const stored = readGuestCart();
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

    stored.updatedAt = new Date().toISOString();
    writeGuestCart(stored);
    return hydrateGuestCart(stored);
  },

  async updateItem(itemId, quantity) {
    if (auth.currentUser) {
      return apiRequest<Cart>('PATCH', `/cart/items/${encodeURIComponent(itemId)}`, {
        body: { quantity },
        requireAuthToken: true,
      });
    }

    const stored = readGuestCart();
    const item = stored.items.find((i) => i.id === itemId);
    if (item) {
      if (quantity <= 0) {
        stored.items = stored.items.filter((i) => i.id !== itemId);
      } else {
        item.quantity = Math.floor(quantity);
      }
      stored.updatedAt = new Date().toISOString();
      writeGuestCart(stored);
    }
    return hydrateGuestCart(stored);
  },

  async removeItem(itemId) {
    if (auth.currentUser) {
      return apiRequest<Cart>('DELETE', `/cart/items/${encodeURIComponent(itemId)}`, {
        requireAuthToken: true,
      });
    }

    const stored = readGuestCart();
    stored.items = stored.items.filter((i) => i.id !== itemId);
    stored.updatedAt = new Date().toISOString();
    writeGuestCart(stored);
    return hydrateGuestCart(stored);
  },

  async applyDiscount(code) {
    if (auth.currentUser) {
      return apiRequest<Cart>('POST', '/cart/discount', {
        body: { code },
        requireAuthToken: true,
      });
    }

    const normalized = code.trim().toUpperCase();
    const discount = await apiRequest<Discount>('GET', `/discounts/validate?code=${encodeURIComponent(normalized)}`);
    const stored = readGuestCart();
    const currentCart = await hydrateGuestCart({ ...stored, discountCode: undefined });
    if (discount.minSubtotal && currentCart.subtotal.amount < discount.minSubtotal.amount) {
      throw new ApiError(422, {
        code: 'discount_min_not_met',
        message: `This code requires a minimum spend of $${(discount.minSubtotal.amount / 100).toFixed(0)}.`,
      });
    }

    stored.discountCode = normalized;
    stored.updatedAt = new Date().toISOString();
    writeGuestCart(stored);
    return hydrateGuestCart(stored);
  },

  async removeDiscount() {
    if (auth.currentUser) {
      return apiRequest<Cart>('DELETE', '/cart/discount', {
        requireAuthToken: true,
      });
    }

    const stored = readGuestCart();
    delete stored.discountCode;
    stored.updatedAt = new Date().toISOString();
    writeGuestCart(stored);
    return hydrateGuestCart(stored);
  },

  async shippingMethods(country) {
    return shippingTable(country);
  },

  async clear() {
    if (auth.currentUser) {
      return apiRequest<Cart>('DELETE', '/cart', {
        requireAuthToken: true,
      });
    }

    const empty: GuestStoredCart = { id: 'cart-guest', items: [], updatedAt: new Date().toISOString() };
    writeGuestCart(empty);
    return hydrateGuestCart(empty);
  },
};

export const d1OrderService: OrderService = {
  async createFromCart(req) {
    return apiRequest<Order>('POST', '/orders', {
      body: req,
      requireAuthToken: true,
    });
  },

  async getMine(id) {
    return apiRequest<Order>('GET', `/orders/${encodeURIComponent(id)}`, {
      requireAuthToken: true,
    });
  },

  async listMine() {
    return apiRequest<Order[]>('GET', '/orders', {
      requireAuthToken: true,
    });
  },

  async listAll(p = {}) {
    const qs = new URLSearchParams();
    if (p.status) qs.set('status', p.status);
    if (p.q) qs.set('q', p.q);
    if (p.page) qs.set('page', String(p.page));
    if (p.pageSize) qs.set('pageSize', String(p.pageSize));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<Paginated<Order>>('GET', `/admin/orders${suffix}`, {
      requireAuthToken: true,
    });
  },

  async getAny(id) {
    return apiRequest<Order>('GET', `/admin/orders/${encodeURIComponent(id)}`, {
      requireAuthToken: true,
    });
  },

  async updateStatus(id, status: OrderStatus, trackingNumber?: string) {
    return apiRequest<Order>('PATCH', `/admin/orders/${encodeURIComponent(id)}/status`, {
      body: { status, trackingNumber },
      requireAuthToken: true,
    });
  },
};

export const d1InventoryService: InventoryService = {
  async list(p = {}) {
    const qs = new URLSearchParams();
    if (p.lowStockOnly) qs.set('lowStockOnly', 'true');
    if (p.q) qs.set('q', p.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<InventoryItem[]>('GET', `/admin/inventory${suffix}`, {
      requireAuthToken: true,
    });
  },

  async adjust(variantId, stock) {
    return apiRequest<InventoryItem>('PUT', `/admin/inventory/${encodeURIComponent(variantId)}`, {
      body: { stock },
      requireAuthToken: true,
    });
  },
};

export const d1PaymentService: PaymentService = {
  async createSession(orderId: string): Promise<PaymentSession> {
    return apiRequest<PaymentSession>('POST', `/orders/${encodeURIComponent(orderId)}/payment-session`, {
      body: {},
      requireAuthToken: true,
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

export const d1CustomerService: CustomerService = {
  async list(p = {}) {
    const qs = new URLSearchParams();
    if (p.q) qs.set('q', p.q);
    if (p.page) qs.set('page', String(p.page));
    if (p.pageSize) qs.set('pageSize', String(p.pageSize));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<Paginated<Customer>>('GET', `/admin/customers${suffix}`, {
      requireAuthToken: true,
    });
  },

  async get(id) {
    return apiRequest<Customer>('GET', `/admin/customers/${encodeURIComponent(id)}`, {
      requireAuthToken: true,
    });
  },
};

export const d1DiscountService: DiscountService = {
  async list() {
    return apiRequest<Discount[]>('GET', '/admin/discounts', {
      requireAuthToken: true,
    });
  },

  async create(input) {
    return apiRequest<Discount>('POST', '/admin/discounts', {
      body: input,
      requireAuthToken: true,
    });
  },

  async update(id, patch) {
    return apiRequest<Discount>('PATCH', `/admin/discounts/${encodeURIComponent(id)}`, {
      body: patch,
      requireAuthToken: true,
    });
  },

  async remove(id) {
    await apiRequest<void>('DELETE', `/admin/discounts/${encodeURIComponent(id)}`, {
      requireAuthToken: true,
    });
  },
};

export const d1AnalyticsService: AnalyticsService = {
  async summary(range) {
    const qs = new URLSearchParams({ from: range.from, to: range.to }).toString();
    return apiRequest<AnalyticsSummary>('GET', `/admin/analytics/summary?${qs}`, {
      requireAuthToken: true,
    });
  },
};

export const d1SettingsService: SettingsService = {
  async get() {
    if (auth.currentUser) {
      try {
        return await apiRequest<StoreSettings>('GET', '/admin/settings', {
          requireAuthToken: true,
        });
      } catch {
        return fetchPublicSettingsFromApi();
      }
    }
    return fetchPublicSettingsFromApi();
  },

  async update(patch: Partial<StoreSettings>) {
    return apiRequest<StoreSettings>('PATCH', '/admin/settings', {
      body: patch,
      requireAuthToken: true,
    });
  },
};

export const d1ContactService: ContactService = {
  async send(msg) {
    await apiRequest<void>('POST', '/contact', { body: msg });
  },
  async subscribe(email) {
    await apiRequest<void>('POST', '/newsletter', { body: { email } });
  },
};
