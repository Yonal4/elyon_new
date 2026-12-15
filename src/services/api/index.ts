/**
 * Real REST implementations of every service interface.
 * Endpoint contracts: docs/API_REQUIREMENTS.md
 */
import { http, tokenStore } from './http';
import type { Services } from '../interfaces';
import type { AuthSession, Product, Collection, Cart, MediaAsset, SiteContent } from '@/types/models';

export const apiServices: Services = {
  auth: {
    async login(req) {
      const s = await http.post<AuthSession>('/auth/login', req);
      tokenStore.set(s.token);
      return s;
    },
    async register(req) {
      const s = await http.post<AuthSession>('/auth/register', req);
      tokenStore.set(s.token);
      return s;
    },
    async logout() {
      try {
        await http.post<void>('/auth/logout');
      } finally {
        tokenStore.set(null);
      }
    },
    async getSession() {
      if (!tokenStore.get()) return null;
      try {
        return await http.get<AuthSession>('/auth/session');
      } catch {
        tokenStore.set(null);
        return null;
      }
    },
    updateProfile: (patch) => http.patch('/account/profile', patch),
    saveAddress: (a) => http.post('/account/addresses', a),
    deleteAddress: (id) => http.delete(`/account/addresses/${id}`),
    requestPasswordReset: (email) => http.post<void>('/auth/password-reset', { email }),
  },
  products: {
    list: (q) => http.get('/products', q as Record<string, string | number | boolean | undefined>),
    getBySlug: (slug) => http.get<Product>(`/products/slug/${encodeURIComponent(slug)}`),
    getById: (id) => http.get<Product>(`/products/${id}`),
    related: (id, limit = 4) => http.get<Product[]>(`/products/${id}/related`, { limit }),
    listCollections: () => http.get<Collection[]>('/collections'),
    getCollectionBySlug: (slug) => http.get<Collection>(`/collections/slug/${encodeURIComponent(slug)}`),
    create: (input) => http.post<Product>('/admin/products', input),
    update: (id, patch) => http.patch<Product>(`/admin/products/${id}`, patch),
    remove: (id) => http.delete<void>(`/admin/products/${id}`),
    createCollection: (input) => http.post<Collection>('/admin/collections', input),
    updateCollection: (id, patch) => http.patch<Collection>(`/admin/collections/${id}`, patch),
    removeCollection: (id) => http.delete<void>(`/admin/collections/${id}`),
  },
  cart: {
    get: () => http.get<Cart>('/cart'),
    addItem: (variantId, quantity) => http.post<Cart>('/cart/items', { variantId, quantity }),
    updateItem: (itemId, quantity) => http.patch<Cart>(`/cart/items/${itemId}`, { quantity }),
    removeItem: (itemId) => http.delete<Cart>(`/cart/items/${itemId}`),
    applyDiscount: (code) => http.post<Cart>('/cart/discount', { code }),
    removeDiscount: () => http.delete<Cart>('/cart/discount'),
    shippingMethods: (country) => http.get('/shipping-methods', { country }),
    clear: () => http.delete<Cart>('/cart'),
  },
  orders: {
    createFromCart: (req) => http.post('/orders', req),
    getMine: (id) => http.get(`/orders/${id}`),
    listMine: () => http.get('/orders'),
    listAll: (p) => http.get('/admin/orders', p as Record<string, string | number | undefined>),
    getAny: (id) => http.get(`/admin/orders/${id}`),
    updateStatus: (id, status, trackingNumber) => http.patch(`/admin/orders/${id}/status`, { status, trackingNumber }),
  },
  inventory: {
    list: (p) => http.get('/admin/inventory', p),
    adjust: (variantId, stock) => http.put(`/admin/inventory/${variantId}`, { stock }),
  },
  payments: {
    createSession: (orderId) => http.post(`/orders/${orderId}/payment-session`),
    getStatus: (orderId) => http.get(`/orders/${orderId}/payment-status`),
  },
  customers: {
    list: (p) => http.get('/admin/customers', p),
    get: (id) => http.get(`/admin/customers/${id}`),
  },
  discounts: {
    list: () => http.get('/admin/discounts'),
    create: (i) => http.post('/admin/discounts', i),
    update: (id, p) => http.patch(`/admin/discounts/${id}`, p),
    remove: (id) => http.delete<void>(`/admin/discounts/${id}`),
  },
  analytics: {
    summary: (range) => http.get('/admin/analytics/summary', range),
  },
  settings: {
    get: () => http.get('/admin/settings'),
    update: (p) => http.patch('/admin/settings', p),
  },
  contact: {
    send: (m) => http.post<void>('/contact', m),
    subscribe: (email) => http.post<void>('/newsletter', { email }),
  },
  cms: {
    getPublished: () => http.get<SiteContent>('/cms/published'),
    getDraft: () => http.get<SiteContent>('/admin/cms/draft'),
    saveDraft: (content) => http.put<SiteContent>('/admin/cms/draft', content),
    publish: (content) => http.post<SiteContent>('/admin/cms/publish', content),
  },
  media: {
    list: () => http.get<MediaAsset[]>('/admin/media'),
    upload: async () => { throw new Error('Direct binary upload not implemented on REST adapter.'); },
    remove: (asset) => http.delete<void>(`/admin/media/${encodeURIComponent(asset.id)}`),
  },
};
