/**
 * TEMPORARY in-memory implementations of the service interfaces.
 * Selected only when VITE_DATA_SOURCE=mock. Replace by setting
 * VITE_DATA_SOURCE=api once the backend exists. Nothing here may be imported
 * by components directly.
 *
 * Deliberate rules:
 *  - Payments are NEVER simulated as successful. createSession always rejects
 *    with `payment_provider_not_configured`.
 *  - Mock credentials are for local UI review only (see docs/API_REQUIREMENTS.md).
 */
import { ApiError, tokenStore } from '../api/http';
import type { Services } from '../interfaces';
import {
  seedCollections, seedCustomers, seedDiscounts, seedOrders, seedProducts, seedSettings,
} from '@/mockdata/seed';
import { DEFAULT_SITE_CONTENT } from '@/content/defaultCms';
import type {
  AnalyticsSummary, AuthSession, Cart, CartItem, Collection, Customer, Discount, ID, InventoryItem, MediaAsset, Money, Order, Paginated, Product, ProductQuery, ShippingMethod, SiteContent,
} from '@/types/models';

const wait = (ms = 220) => new Promise((r) => setTimeout(r, ms));
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const usd = (amount: number): Money => ({ amount, currency: 'USD' });
const uid = (p: string) => `${p}-${Math.random().toString(36).slice(2, 10)}`;

let products: Product[] = clone(seedProducts);
let collections: Collection[] = clone(seedCollections);
let customers: Customer[] = clone(seedCustomers);
let orders: Order[] = clone(seedOrders);
let discounts: Discount[] = clone(seedDiscounts);
let settings = clone(seedSettings);

const MOCK_PASSWORDS: Record<string, string> = { 'admin@elyonvoss.example': 'admin-demo' };
const DEFAULT_MOCK_PASSWORD = 'demo-password';

const SESSION_KEY = 'ev.mock.session';
const CART_KEY = 'ev.mock.cart';

const read = <T,>(k: string): T | null => {
  try {
    const v = localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
};
const write = (k: string, v: unknown) => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* ignore */
  }
};

function currentUser(): Customer | null {
  const s = read<{ id: ID }>(SESSION_KEY);
  return s ? customers.find((c) => c.id === s.id) ?? null : null;
}
function requireUser(): Customer {
  const u = currentUser();
  if (!u) throw new ApiError(401, { code: 'unauthenticated', message: 'Please sign in to continue.' });
  return u;
}
function requireAdmin(): Customer {
  const u = requireUser();
  if (u.role !== 'admin') throw new ApiError(403, { code: 'forbidden', message: 'Administrator access required.' });
  return u;
}
const toSession = (u: Customer): AuthSession => ({ user: clone(u), token: `mock-${u.id}`, expiresAt: new Date(Date.now() + 864e5).toISOString() });

/* ---------- cart math ---------- */
interface CartState { items: CartItem[]; discountCode?: string }
const loadCart = (): CartState => read<CartState>(CART_KEY) ?? { items: [] };

function priceCart(state: CartState, shippingAmount?: number): Cart {
  const subtotal = state.items.reduce((s, i) => s + i.unitPrice.amount * i.quantity, 0);
  let discount = 0;
  let freeShip = false;
  const d = state.discountCode ? discounts.find((x) => x.code === state.discountCode && x.active) : undefined;
  if (d) {
    if (d.type === 'percentage') discount = Math.round((subtotal * d.value) / 100);
    if (d.type === 'fixed') discount = Math.min(d.value, subtotal);
    if (d.type === 'free_shipping') freeShip = true;
  }
  const ship = state.items.length === 0 ? 0 : shippingAmount ?? (freeShip || subtotal >= settings.freeShippingThreshold.amount ? 0 : 2500);
  const taxable = subtotal - discount;
  const tax = Math.round(taxable * settings.taxRate);
  return {
    id: 'cart-local',
    items: state.items,
    discountCode: state.discountCode,
    subtotal: usd(subtotal),
    discount: usd(discount),
    shipping: usd(ship),
    tax: usd(tax),
    total: usd(taxable + ship + tax),
  };
}
const saveCart = (s: CartState) => { write(CART_KEY, s); return priceCart(s); };

function findVariant(variantId: ID) {
  for (const p of products) {
    const v = p.variants.find((x) => x.id === variantId);
    if (v) return { p, v };
  }
  throw new ApiError(404, { code: 'variant_not_found', message: 'This item is no longer available.' });
}

function paginate<T>(items: T[], page = 1, pageSize = 20): Paginated<T> {
  return { items: items.slice((page - 1) * pageSize, page * pageSize), total: items.length, page, pageSize };
}

function queryProducts(q: ProductQuery): Product[] {
  let list = products.filter((p) => (q.status ? p.status === q.status : p.status === 'active'));
  if (q.q) {
    const t = q.q.toLowerCase();
    list = list.filter((p) => [p.name, p.subtitle, p.category, ...p.tags].join(' ').toLowerCase().includes(t));
  }
  if (q.category) list = list.filter((p) => p.category.toLowerCase() === q.category!.toLowerCase());
  if (q.collection) {
    const c = collections.find((x) => x.slug === q.collection);
    list = list.filter((p) => !!c && p.collectionIds.includes(c.id));
  }
  if (q.size) list = list.filter((p) => p.variants.some((v) => v.size === q.size && v.stock > 0));
  if (q.color) list = list.filter((p) => p.variants.some((v) => v.color === q.color));
  if (q.minPrice !== undefined) list = list.filter((p) => p.price.amount >= q.minPrice! * 100);
  if (q.maxPrice !== undefined) list = list.filter((p) => p.price.amount <= q.maxPrice! * 100);
  if (q.limitedOnly) list = list.filter((p) => p.limitedEdition);
  switch (q.sort) {
    case 'newest': list = [...list].sort((a, b) => Number(b.isNew) - Number(a.isNew)); break;
    case 'price-asc': list = [...list].sort((a, b) => a.price.amount - b.price.amount); break;
    case 'price-desc': list = [...list].sort((a, b) => b.price.amount - a.price.amount); break;
    default: break;
  }
  return list;
}

const shippingTable = (country: string): ShippingMethod[] => {
  const domestic = ['US'].includes(country);
  return [
    { id: 'ship-standard', name: 'Standard', description: 'Tracked, signature on delivery', estimatedDays: domestic ? '3–5 business days' : '5–8 business days', price: usd(domestic ? 1500 : 2500) },
    { id: 'ship-express', name: 'Express', description: 'Priority courier, fully insured', estimatedDays: domestic ? '1–2 business days' : '2–4 business days', price: usd(domestic ? 3000 : 4500) },
  ];
};

function inventoryRows(): InventoryItem[] {
  return products.flatMap((p) =>
    p.variants.map((v) => ({
      variantId: v.id, productId: p.id, productName: p.name, sku: v.sku, size: v.size, color: v.color, stock: v.stock, lowStockThreshold: settings.lowStockThreshold,
    })),
  );
}

export const mockServices: Services = {
  auth: {
    async login({ email, password }) {
      await wait();
      const u = customers.find((c) => c.email.toLowerCase() === email.toLowerCase());
      const expected = u ? MOCK_PASSWORDS[u.email] ?? DEFAULT_MOCK_PASSWORD : null;
      if (!u || password !== expected) throw new ApiError(401, { code: 'invalid_credentials', message: 'The email or password you entered is incorrect.' });
      write(SESSION_KEY, { id: u.id });
      const s = toSession(u);
      tokenStore.set(s.token);
      return s;
    },
    async register(req) {
      await wait();
      if (customers.some((c) => c.email.toLowerCase() === req.email.toLowerCase())) {
        throw new ApiError(409, { code: 'email_taken', message: 'An account with this email already exists.', fields: { email: 'Email already in use' } });
      }
      const u: Customer = {
        id: uid('u'), email: req.email, firstName: req.firstName, lastName: req.lastName, addresses: [], marketingOptIn: req.marketingOptIn,
        ordersCount: 0, totalSpent: usd(0), createdAt: new Date().toISOString(), role: 'customer',
      };
      customers.push(u);
      MOCK_PASSWORDS[u.email] = req.password;
      write(SESSION_KEY, { id: u.id });
      const s = toSession(u);
      tokenStore.set(s.token);
      return s;
    },
    async logout() { await wait(80); write(SESSION_KEY, null); tokenStore.set(null); },
    async getSession() { await wait(60); const u = currentUser(); return u ? toSession(u) : null; },
    async updateProfile(patch) { await wait(); const u = requireUser(); Object.assign(u, patch); return clone(u); },
    async saveAddress(a) {
      await wait(); const u = requireUser();
      if (a.id) u.addresses = u.addresses.map((x) => (x.id === a.id ? a : x));
      else u.addresses.push({ ...a, id: uid('a') });
      return clone(u);
    },
    async deleteAddress(id) { await wait(); const u = requireUser(); u.addresses = u.addresses.filter((a) => a.id !== id); return clone(u); },
    async requestPasswordReset() { await wait(); },
  },

  products: {
    async list(q = {}) { await wait(); const l = queryProducts(q); return clone(paginate(l, q.page, q.pageSize ?? 24)); },
    async getBySlug(slug) {
      await wait(); const p = products.find((x) => x.slug === slug && x.status !== 'archived');
      if (!p) throw new ApiError(404, { code: 'not_found', message: 'This product could not be found.' });
      return clone(p);
    },
    async getById(id) {
      await wait(); const p = products.find((x) => x.id === id);
      if (!p) throw new ApiError(404, { code: 'not_found', message: 'This product could not be found.' });
      return clone(p);
    },
    async related(id, limit = 4) {
      await wait(); const p = products.find((x) => x.id === id);
      if (!p) return [];
      const rel = products.filter((x) => x.id !== id && x.status === 'active' && (x.category === p.category || x.collectionIds.some((c) => p.collectionIds.includes(c))));
      return clone(rel.slice(0, limit));
    },
    async listCollections() {
      await wait();
      return clone(collections.filter((c) => c.status === 'published' || currentUser()?.role === 'admin').map((c) => ({ ...c, productCount: products.filter((p) => p.collectionIds.includes(c.id) && p.status === 'active').length })));
    },
    async getCollectionBySlug(slug) {
      await wait(); const c = collections.find((x) => x.slug === slug);
      if (!c) throw new ApiError(404, { code: 'not_found', message: 'This collection could not be found.' });
      return clone({ ...c, productCount: products.filter((p) => p.collectionIds.includes(c.id) && p.status === 'active').length });
    },
    async create(input) { await wait(); requireAdmin(); const now = new Date().toISOString(); const p: Product = { ...input, id: uid('p'), createdAt: now, updatedAt: now }; products.unshift(p); return clone(p); },
    async update(id, patch) {
      await wait(); requireAdmin(); const p = products.find((x) => x.id === id);
      if (!p) throw new ApiError(404, { code: 'not_found', message: 'Product not found.' });
      Object.assign(p, patch, { updatedAt: new Date().toISOString() }); return clone(p);
    },
    async remove(id) { await wait(); requireAdmin(); products = products.filter((p) => p.id !== id); },
    async createCollection(input) { await wait(); requireAdmin(); const c: Collection = { ...input, id: uid('c'), productCount: 0 }; collections.push(c); return clone(c); },
    async updateCollection(id, patch) {
      await wait(); requireAdmin(); const c = collections.find((x) => x.id === id);
      if (!c) throw new ApiError(404, { code: 'not_found', message: 'Collection not found.' });
      Object.assign(c, patch); return clone(c);
    },
    async removeCollection(id) { await wait(); requireAdmin(); collections = collections.filter((c) => c.id !== id); },
  },

  cart: {
    async get() { await wait(60); return priceCart(loadCart()); },
    async addItem(variantId, quantity) {
      await wait(120);
      const { p, v } = findVariant(variantId);
      if (v.stock <= 0) throw new ApiError(409, { code: 'out_of_stock', message: 'This size is currently sold out.' });
      const s = loadCart();
      const existing = s.items.find((i) => i.variantId === variantId);
      if (existing) existing.quantity = Math.min(existing.quantity + quantity, v.stock);
      else s.items.push({ id: uid('ci'), productId: p.id, variantId, slug: p.slug, name: p.name, size: v.size, color: v.color, image: p.images[0], unitPrice: v.price ?? p.price, quantity: Math.min(quantity, v.stock), maxQuantity: v.stock });
      return saveCart(s);
    },
    async updateItem(itemId, quantity) {
      await wait(80); const s = loadCart(); const i = s.items.find((x) => x.id === itemId);
      if (i) { if (quantity <= 0) s.items = s.items.filter((x) => x.id !== itemId); else i.quantity = Math.min(quantity, i.maxQuantity); }
      return saveCart(s);
    },
    async removeItem(itemId) { await wait(80); const s = loadCart(); s.items = s.items.filter((x) => x.id !== itemId); return saveCart(s); },
    async applyDiscount(code) {
      await wait(); const s = loadCart(); const c = code.trim().toUpperCase();
      const d = discounts.find((x) => x.code === c && x.active);
      if (!d) throw new ApiError(404, { code: 'invalid_discount', message: 'This code is not valid.' });
      const sub = priceCart(s).subtotal.amount;
      if (d.minSubtotal && sub < d.minSubtotal.amount) throw new ApiError(422, { code: 'discount_min_not_met', message: `This code requires a minimum spend of $${d.minSubtotal.amount / 100}.` });
      s.discountCode = c; return saveCart(s);
    },
    async removeDiscount() { await wait(80); const s = loadCart(); delete s.discountCode; return saveCart(s); },
    async shippingMethods(country) { await wait(100); return shippingTable(country); },
    async clear() { await wait(50); return saveCart({ items: [] }); },
  },

  orders: {
    async createFromCart(req) {
      await wait(400);
      const cart = priceCart(loadCart());
      if (cart.items.length === 0) throw new ApiError(422, { code: 'empty_cart', message: 'Your bag is empty.' });
      const method = shippingTable(req.shippingAddress.country).find((m) => m.id === req.shippingMethodId);
      if (!method) throw new ApiError(422, { code: 'invalid_shipping_method', message: 'Please choose a delivery method.' });
      const priced = priceCart(loadCart(), cart.discountCode && discounts.find((d) => d.code === cart.discountCode)?.type === 'free_shipping' ? 0 : method.price.amount);
      const u = currentUser();
      const o: Order = {
        id: uid('o'), number: `EV-${10240 + orders.length}`, customerId: u?.id ?? null, email: req.email, status: 'pending', paymentStatus: 'unpaid',
        lines: priced.items.map((i) => ({ productId: i.productId, variantId: i.variantId, name: i.name, size: i.size, color: i.color, image: i.image, quantity: i.quantity, unitPrice: i.unitPrice })),
        shippingAddress: req.shippingAddress, billingAddress: req.billingAddress, shippingMethod: method.name,
        subtotal: priced.subtotal, discount: priced.discount, shipping: priced.shipping, tax: priced.tax, total: priced.total, placedAt: new Date().toISOString(),
      };
      orders.unshift(o);
      return clone(o);
    },
    async getMine(id) {
      await wait(); const o = orders.find((x) => x.id === id);
      if (!o) throw new ApiError(404, { code: 'not_found', message: 'Order not found.' });
      return clone(o);
    },
    async listMine() { await wait(); const u = requireUser(); return clone(orders.filter((o) => o.customerId === u.id)); },
    async listAll(p = {}) {
      await wait(); requireAdmin();
      let l = orders;
      if (p.status) l = l.filter((o) => o.status === p.status);
      if (p.q) { const t = p.q.toLowerCase(); l = l.filter((o) => o.number.toLowerCase().includes(t) || o.email.toLowerCase().includes(t)); }
      return clone(paginate(l, p.page, p.pageSize ?? 50));
    },
    async getAny(id) {
      await wait(); requireAdmin(); const o = orders.find((x) => x.id === id);
      if (!o) throw new ApiError(404, { code: 'not_found', message: 'Order not found.' });
      return clone(o);
    },
    async updateStatus(id, status, trackingNumber) {
      await wait(); requireAdmin(); const o = orders.find((x) => x.id === id);
      if (!o) throw new ApiError(404, { code: 'not_found', message: 'Order not found.' });
      o.status = status; if (trackingNumber) o.trackingNumber = trackingNumber; return clone(o);
    },
  },

  inventory: {
    async list(p = {}) {
      await wait(); requireAdmin(); let rows = inventoryRows();
      if (p.lowStockOnly) rows = rows.filter((r) => r.stock <= r.lowStockThreshold);
      if (p.q) { const t = p.q.toLowerCase(); rows = rows.filter((r) => (r.productName + r.sku).toLowerCase().includes(t)); }
      return clone(rows);
    },
    async adjust(variantId, stock) {
      await wait(150); requireAdmin(); const { v } = findVariant(variantId); v.stock = Math.max(0, stock);
      return clone(inventoryRows().find((r) => r.variantId === variantId)!);
    },
  },

  payments: {
    async createSession() {
      await wait(300);
      // Intentionally NOT simulating success. A real payment provider must be wired in the backend.
      throw new ApiError(503, { code: 'payment_provider_not_configured', message: 'Payment processing is not connected yet. Your order has been saved as pending and no payment has been taken.' });
    },
    async getStatus(orderId) {
      await wait(100); const o = orders.find((x) => x.id === orderId);
      if (!o) throw new ApiError(404, { code: 'not_found', message: 'Order not found.' });
      return { id: o.id, paymentStatus: o.paymentStatus, status: o.status };
    },
  },

  customers: {
    async list(p = {}) {
      await wait(); requireAdmin(); let l = customers.filter((c) => c.role === 'customer');
      if (p.q) { const t = p.q.toLowerCase(); l = l.filter((c) => (c.email + c.firstName + c.lastName).toLowerCase().includes(t)); }
      return clone(paginate(l, p.page, p.pageSize ?? 50));
    },
    async get(id) {
      await wait(); requireAdmin(); const c = customers.find((x) => x.id === id);
      if (!c) throw new ApiError(404, { code: 'not_found', message: 'Customer not found.' });
      return clone(c);
    },
  },

  discounts: {
    async list() { await wait(); requireAdmin(); return clone(discounts); },
    async create(i) { await wait(); requireAdmin(); const d: Discount = { ...i, code: i.code.toUpperCase(), id: uid('d'), usageCount: 0 }; discounts.push(d); return clone(d); },
    async update(id, patch) { await wait(); requireAdmin(); const d = discounts.find((x) => x.id === id); if (!d) throw new ApiError(404, { code: 'not_found', message: 'Discount not found.' }); Object.assign(d, patch); return clone(d); },
    async remove(id) { await wait(); requireAdmin(); discounts = discounts.filter((d) => d.id !== id); },
  },

  analytics: {
    async summary(range) {
      await wait(300); requireAdmin();
      const paid = orders.filter((o) => o.paymentStatus === 'paid');
      const revenue = paid.reduce((s, o) => s + o.total.amount, 0);
      const days = 30;
      const series = Array.from({ length: days }, (_, i) => {
        const d = new Date(range.to); d.setDate(d.getDate() - (days - 1 - i));
        const o = paid.filter((x) => x.placedAt.slice(0, 10) === d.toISOString().slice(0, 10));
        return { date: d.toISOString().slice(0, 10), revenue: o.reduce((s, x) => s + x.total.amount, 0), orders: o.length };
      });
      const map = new Map<ID, { name: string; units: number; revenue: number }>();
      paid.forEach((o) => o.lines.forEach((l) => { const e = map.get(l.productId) ?? { name: l.name, units: 0, revenue: 0 }; e.units += l.quantity; e.revenue += l.unitPrice.amount * l.quantity; map.set(l.productId, e); }));
      const out: AnalyticsSummary = {
        range, revenue: usd(revenue), orders: paid.length, averageOrderValue: usd(paid.length ? Math.round(revenue / paid.length) : 0),
        newCustomers: customers.filter((c) => c.role === 'customer').length, conversionRate: 0,
        revenueSeries: series,
        topProducts: [...map.entries()].map(([productId, v]) => ({ productId, name: v.name, units: v.units, revenue: usd(v.revenue) })).sort((a, b) => b.revenue.amount - a.revenue.amount).slice(0, 5),
        channels: [],
      };
      return out;
    },
  },

  settings: {
    async get() { await wait(); requireAdmin(); return clone(settings); },
    async update(p) { await wait(); requireAdmin(); settings = { ...settings, ...p }; return clone(settings); },
  },

  contact: {
    async send() { await wait(500); },
    async subscribe() { await wait(300); },
  },

  cms: {
    async getPublished() {
      await wait(60);
      return clone(read<SiteContent>('ev.mock.cms.published') ?? DEFAULT_SITE_CONTENT);
    },
    async getDraft() {
      await wait(60);
      requireAdmin();
      const draft = read<SiteContent>('ev.mock.cms.draft');
      if (draft) return clone(draft);
      const pub = read<SiteContent>('ev.mock.cms.published') ?? DEFAULT_SITE_CONTENT;
      return clone({ ...pub, id: 'draft' });
    },
    async saveDraft(content) {
      await wait(120);
      requireAdmin();
      const next: SiteContent = {
        ...clone(content),
        id: 'draft',
        version: (content.version || 0) + 1,
        updatedAt: new Date().toISOString(),
      };
      write('ev.mock.cms.draft', next);
      return clone(next);
    },
    async publish(content) {
      await wait(150);
      requireAdmin();
      const src = content ?? read<SiteContent>('ev.mock.cms.draft') ?? DEFAULT_SITE_CONTENT;
      const now = new Date().toISOString();
      const ver = (src.version || 0) + 1;
      const draftDoc: SiteContent = { ...clone(src), id: 'draft', version: ver, updatedAt: now, publishedAt: now };
      const pubDoc: SiteContent = { ...clone(src), id: 'published', version: ver, updatedAt: now, publishedAt: now };
      write('ev.mock.cms.draft', draftDoc);
      write('ev.mock.cms.published', pubDoc);
      return clone(pubDoc);
    },
  },

  media: {
    async list() {
      await wait(60);
      requireAdmin();
      return clone(read<MediaAsset[]>('ev.mock.media') ?? []);
    },
    async upload(file, opts) {
      await wait(120);
      requireAdmin();
      const asset: MediaAsset = {
        id: uid('med'),
        url: URL.createObjectURL(file),
        name: file.name,
        contentType: file.type,
        sizeBytes: file.size,
        variant: opts?.variant ?? 'general',
        storageProvider: 'server_media',
        createdAt: new Date().toISOString(),
      };
      const cur = read<MediaAsset[]>('ev.mock.media') ?? [];
      write('ev.mock.media', [asset, ...cur]);
      return clone(asset);
    },
    async remove(asset) {
      await wait(80);
      requireAdmin();
      const cur = read<MediaAsset[]>('ev.mock.media') ?? [];
      write('ev.mock.media', cur.filter((x) => x.id !== asset.id));
    },
  },
};
