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
import type { ProductService } from '@/services/interfaces';
import type { Collection, Product, ProductQuery } from '@/types/models';
import { makeId, paginate, stripUndefined } from './helpers';

async function isCurrentUserAdmin(): Promise<boolean> {
  const user = auth.currentUser;
  if (!user) return false;
  if (user.emailVerified && user.email?.toLowerCase() === 'teckyo987@gmail.com') {
    return true;
  }
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

async function fetchProductsByStatus(status: 'active' | 'draft' | 'archived'): Promise<Product[]> {
  try {
    const q = query(collection(db, 'products'), where('status', '==', status), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Product);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'products');
  }
}

export const firebaseCatalogService: ProductService = {
  async list(q: ProductQuery = {}) {
    const requestedStatus = q.status;
    let list: Product[];

    if (requestedStatus && requestedStatus !== 'active') {
      const admin = await isCurrentUserAdmin();
      list = admin ? await fetchProductsByStatus(requestedStatus) : [];
    } else {
      list = await fetchProductsByStatus('active');
    }

    if (q.q) {
      const term = q.q.trim().toLowerCase();
      list = list.filter((p) =>
        [p.name, p.subtitle, p.category, ...p.tags].join(' ').toLowerCase().includes(term),
      );
    }
    if (q.category) {
      const cat = q.category.toLowerCase();
      list = list.filter((p) => p.category.toLowerCase() === cat);
    }
    if (q.collection) {
      const col = await this.getCollectionBySlug(q.collection).catch(() => null);
      list = list.filter((p) => !!col && p.collectionIds.includes(col.id));
    }
    if (q.size) {
      list = list.filter((p) => p.variants.some((v) => v.size === q.size && v.stock > 0));
    }
    if (q.color) {
      list = list.filter((p) => p.variants.some((v) => v.color === q.color));
    }
    if (q.minPrice !== undefined) {
      list = list.filter((p) => p.price.amount >= q.minPrice! * 100);
    }
    if (q.maxPrice !== undefined) {
      list = list.filter((p) => p.price.amount <= q.maxPrice! * 100);
    }
    if (q.limitedOnly) {
      list = list.filter((p) => p.limitedEdition);
    }

    switch (q.sort) {
      case 'newest':
        list = [...list].sort((a, b) => Number(b.isNew) - Number(a.isNew) || b.createdAt.localeCompare(a.createdAt));
        break;
      case 'price-asc':
        list = [...list].sort((a, b) => a.price.amount - b.price.amount);
        break;
      case 'price-desc':
        list = [...list].sort((a, b) => b.price.amount - a.price.amount);
        break;
      default:
        list = [...list].sort((a, b) => Number(b.limitedEdition) - Number(a.limitedEdition));
        break;
    }

    return paginate(list, q.page ?? 1, q.pageSize ?? 24);
  },

  async getBySlug(slug: string): Promise<Product> {
    try {
      const q = query(
        collection(db, 'products'),
        where('slug', '==', slug),
        where('status', '==', 'active'),
        limit(1),
      );
      const snap = await getDocs(q);
      if (!snap.empty) return snap.docs[0].data() as Product;

      if (await isCurrentUserAdmin()) {
        const adminQ = query(collection(db, 'products'), where('slug', '==', slug), limit(1));
        const adminSnap = await getDocs(adminQ);
        if (!adminSnap.empty) {
          const prod = adminSnap.docs[0].data() as Product;
          if (prod.status !== 'archived') return prod;
        }
      }
      throw new ApiError(404, { code: 'not_found', message: 'This product could not be found.' });
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.LIST, 'products');
    }
  },

  async getById(id: string): Promise<Product> {
    try {
      const snap = await getDoc(doc(db, 'products', id));
      if (!snap.exists()) {
        throw new ApiError(404, { code: 'not_found', message: 'This product could not be found.' });
      }
      return snap.data() as Product;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.GET, `products/${id}`);
    }
  },

  async related(productId: string, maxItems = 4): Promise<Product[]> {
    const p = await this.getById(productId);
    const active = await fetchProductsByStatus('active');
    const rel = active.filter(
      (x) =>
        x.id !== productId &&
        (x.category === p.category || x.collectionIds.some((c) => p.collectionIds.includes(c))),
    );
    return rel.slice(0, maxItems);
  },

  async listCollections(): Promise<Collection[]> {
    const admin = await isCurrentUserAdmin();
    try {
      const q = admin
        ? query(collection(db, 'collections'), limit(100))
        : query(collection(db, 'collections'), where('status', '==', 'published'), limit(100));
      const snap = await getDocs(q);
      const cols = snap.docs.map((d) => d.data() as Collection);
      const activeProducts = await fetchProductsByStatus('active');
      return cols.map((c) => ({
        ...c,
        productCount: activeProducts.filter((p) => p.collectionIds.includes(c.id)).length,
      }));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'collections');
    }
  },

  async getCollectionBySlug(slug: string): Promise<Collection> {
    try {
      const admin = await isCurrentUserAdmin();
      const q = admin
        ? query(collection(db, 'collections'), where('slug', '==', slug), limit(1))
        : query(
            collection(db, 'collections'),
            where('slug', '==', slug),
            where('status', '==', 'published'),
            limit(1),
          );
      const snap = await getDocs(q);
      if (snap.empty) {
        throw new ApiError(404, { code: 'not_found', message: 'This collection could not be found.' });
      }
      const c = snap.docs[0].data() as Collection;
      const activeProducts = await fetchProductsByStatus('active');
      return {
        ...c,
        productCount: activeProducts.filter((p) => p.collectionIds.includes(c.id)).length,
      };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.LIST, 'collections');
    }
  },

  async create(input): Promise<Product> {
    for (const img of input.images ?? []) {
      if (typeof img?.url === 'string' && /^data:/i.test(img.url.trim()) && !/^data:image\/svg\+xml;/i.test(img.url.trim())) {
        throw new Error('Inline binary image data cannot be stored in Firestore. Please upload the image to Cloudflare R2.');
      }
    }
    const id = makeId('p');
    const now = new Date().toISOString();
    const cleanSlug = (input.slug || input.name)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    const sourceVariants =
      input.variants.length > 0
        ? input.variants
        : [{ id: `${id}-os`, sku: `${id.toUpperCase()}-OS`, size: 'One size', color: 'Black', stock: 0 }];
    const product: Product = stripUndefined({
      ...input,
      id,
      slug: cleanSlug || id.toLowerCase(),
      variants: sourceVariants.map((v, idx) => ({
        ...v,
        id: (v.id || `${id}-v${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '-'),
      })),
      createdAt: now,
      updatedAt: now,
    });

    try {
      await setDoc(doc(db, 'products', id), product);
      return product;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `products/${id}`);
    }
  },

  async update(id: string, patch: Partial<Product>): Promise<Product> {
    for (const img of patch.images ?? []) {
      if (typeof img?.url === 'string' && /^data:/i.test(img.url.trim()) && !/^data:image\/svg\+xml;/i.test(img.url.trim())) {
        throw new Error('Inline binary image data cannot be stored in Firestore. Please upload the image to Cloudflare R2.');
      }
    }
    const path = `products/${id}`;
    const ref = doc(db, 'products', id);
    try {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        throw new ApiError(404, { code: 'not_found', message: 'Product not found.' });
      }
      const existing = snap.data() as Product;
      const next: Product = stripUndefined({
        ...existing,
        ...patch,
        id: existing.id,
        createdAt: existing.createdAt,
        updatedAt: new Date().toISOString(),
      });
      await setDoc(ref, next);
      return next;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  },

  async remove(id: string): Promise<void> {
    try {
      await deleteDoc(doc(db, 'products', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `products/${id}`);
    }
  },

  async createCollection(input): Promise<Collection> {
    for (const u of [input.heroImage?.url, input.mobileHeroImage?.url]) {
      if (typeof u === 'string' && /^data:/i.test(u.trim()) && !/^data:image\/svg\+xml;/i.test(u.trim())) {
        throw new Error('Inline binary image data cannot be stored in Firestore. Please upload the image to Cloudflare R2.');
      }
    }
    const id = makeId('c');
    const cleanSlug = (input.slug || input.name)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    const col: Collection = stripUndefined({
      ...input,
      id,
      slug: cleanSlug || id.toLowerCase(),
      heroImage: {
        url: input.heroImage?.url || '',
        alt: input.heroImage?.alt || input.name,
      },
      productCount: 0,
    });
    try {
      await setDoc(doc(db, 'collections', id), col);
      return col;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `collections/${id}`);
    }
  },

  async updateCollection(id: string, patch: Partial<Collection>): Promise<Collection> {
    for (const u of [patch.heroImage?.url, patch.mobileHeroImage?.url]) {
      if (typeof u === 'string' && /^data:/i.test(u.trim()) && !/^data:image\/svg\+xml;/i.test(u.trim())) {
        throw new Error('Inline binary image data cannot be stored in Firestore. Please upload the image to Cloudflare R2.');
      }
    }
    const path = `collections/${id}`;
    const ref = doc(db, 'collections', id);
    try {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        throw new ApiError(404, { code: 'not_found', message: 'Collection not found.' });
      }
      const existing = snap.data() as Collection;
      const next: Collection = stripUndefined({
        ...existing,
        ...patch,
        id: existing.id,
      });
      await setDoc(ref, next);
      return next;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  },

  async removeCollection(id: string): Promise<void> {
    try {
      await deleteDoc(doc(db, 'collections', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `collections/${id}`);
    }
  },
};
