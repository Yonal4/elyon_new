import { auth } from '@/lib/firebase';
import { ApiError, API_BASE_URL } from '@/services/api/http';
import { apiRequest } from './helpers';
import type { ProductService } from '@/services/interfaces';
import type { Collection, Paginated, Product, ProductQuery } from '@/types/models';

async function optionalAuthGet<T>(path: string, query?: Record<string, string | number | boolean | undefined>): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const user = auth.currentUser;
  if (user) {
    try {
      headers.Authorization = `Bearer ${await user.getIdToken()}`;
    } catch {
      /* proceed unauthenticated */
    }
  }

  const qs = new URLSearchParams();
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    }
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const res = await fetch(`${API_BASE_URL}${path}${suffix}`, { method: 'GET', headers });
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) throw new ApiError(res.status, data ?? {});
  return data as T;
}

export const d1CatalogService: ProductService = {
  async list(q: ProductQuery = {}): Promise<Paginated<Product>> {
    return optionalAuthGet<Paginated<Product>>('/products', {
      q: q.q,
      category: q.category,
      collection: q.collection,
      size: q.size,
      color: q.color,
      minPrice: q.minPrice,
      maxPrice: q.maxPrice,
      limitedOnly: q.limitedOnly,
      sort: q.sort,
      status: q.status,
      page: q.page,
      pageSize: q.pageSize,
    });
  },

  async getBySlug(slug: string): Promise<Product> {
    return optionalAuthGet<Product>(`/products/slug/${encodeURIComponent(slug)}`);
  },

  async getById(id: string): Promise<Product> {
    return optionalAuthGet<Product>(`/products/${encodeURIComponent(id)}`);
  },

  async related(productId: string, limit = 4): Promise<Product[]> {
    return optionalAuthGet<Product[]>(`/products/${encodeURIComponent(productId)}/related`, { limit });
  },

  async listCollections(): Promise<Collection[]> {
    return optionalAuthGet<Collection[]>('/collections');
  },

  async getCollectionBySlug(slug: string): Promise<Collection> {
    return optionalAuthGet<Collection>(`/collections/slug/${encodeURIComponent(slug)}`);
  },

  async create(input) {
    return apiRequest<Product>('POST', '/admin/products', {
      body: input,
      requireAuthToken: true,
    });
  },

  async update(id, patch) {
    return apiRequest<Product>('PATCH', `/admin/products/${encodeURIComponent(id)}`, {
      body: patch,
      requireAuthToken: true,
    });
  },

  async remove(id) {
    await apiRequest<void>('DELETE', `/admin/products/${encodeURIComponent(id)}`, {
      requireAuthToken: true,
    });
  },

  async createCollection(input) {
    return apiRequest<Collection>('POST', '/admin/collections', {
      body: input,
      requireAuthToken: true,
    });
  },

  async updateCollection(id, patch) {
    return apiRequest<Collection>('PATCH', `/admin/collections/${encodeURIComponent(id)}`, {
      body: patch,
      requireAuthToken: true,
    });
  },

  async removeCollection(id) {
    await apiRequest<void>('DELETE', `/admin/collections/${encodeURIComponent(id)}`, {
      requireAuthToken: true,
    });
  },
};
