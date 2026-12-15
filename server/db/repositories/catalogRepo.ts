import crypto from 'node:crypto';
import type {
  Collection,
  InventoryItem,
  Paginated,
  Product,
  ProductImage,
  ProductQuery,
  ProductVariant,
} from '../../../src/types/models';
import { DEFAULT_SETTINGS, usd } from '../../../shared/pricing';
import { getDb } from '../d1';
import { ensureSchema } from '../schema';

interface ProductRow {
  id: string;
  slug: string;
  name: string;
  subtitle: string;
  description: string;
  details_json: string;
  materials: string;
  care: string;
  price_cents: number;
  compare_at_price_cents: number | null;
  category: string;
  images_json: string;
  tags_json: string;
  status: 'draft' | 'active' | 'archived';
  limited_edition: number;
  edition_size: number | null;
  is_new: number;
  created_at: string;
  updated_at: string;
}

interface VariantRow {
  id: string;
  product_id: string;
  sku: string;
  size: string;
  color: string;
  stock: number;
  price_cents: number | null;
  sort_order: number;
}

interface CollectionRow {
  id: string;
  slug: string;
  name: string;
  season: string;
  description: string;
  hero_image_json: string;
  mobile_hero_image_json: string | null;
  status: 'draft' | 'published';
  featured: number;
  created_at: string;
  updated_at: string;
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

function mapVariant(row: VariantRow): ProductVariant {
  return {
    id: row.id,
    sku: row.sku,
    size: row.size,
    color: row.color,
    stock: Number(row.stock ?? 0),
    ...(row.price_cents !== null && row.price_cents !== undefined
      ? { price: usd(Number(row.price_cents)) }
      : {}),
  };
}

function mapProduct(row: ProductRow, collectionIds: string[], variants: ProductVariant[]): Product {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    subtitle: row.subtitle,
    description: row.description,
    details: safeJsonParse<string[]>(row.details_json, []),
    materials: row.materials,
    care: row.care,
    price: usd(Number(row.price_cents)),
    ...(row.compare_at_price_cents !== null && row.compare_at_price_cents !== undefined
      ? { compareAtPrice: usd(Number(row.compare_at_price_cents)) }
      : {}),
    category: row.category,
    collectionIds,
    images: safeJsonParse<ProductImage[]>(row.images_json, []),
    variants,
    tags: safeJsonParse<string[]>(row.tags_json, []),
    status: row.status,
    limitedEdition: Boolean(row.limited_edition),
    ...(row.edition_size !== null && row.edition_size !== undefined
      ? { editionSize: Number(row.edition_size) }
      : {}),
    isNew: Boolean(row.is_new),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function hydrateProducts(rows: ProductRow[]): Promise<Product[]> {
  if (rows.length === 0) return [];
  const db = getDb();
  const [variantRows, colJoinRows] = await Promise.all([
    db.query<VariantRow>('SELECT * FROM product_variants ORDER BY sort_order ASC, id ASC'),
    db.query<{ product_id: string; collection_id: string }>(
      'SELECT product_id, collection_id FROM product_collections',
    ),
  ]);

  const variantsByProduct = new Map<string, ProductVariant[]>();
  for (const v of variantRows) {
    const list = variantsByProduct.get(v.product_id) ?? [];
    list.push(mapVariant(v));
    variantsByProduct.set(v.product_id, list);
  }

  const colsByProduct = new Map<string, string[]>();
  for (const c of colJoinRows) {
    const list = colsByProduct.get(c.product_id) ?? [];
    list.push(c.collection_id);
    colsByProduct.set(c.product_id, list);
  }

  return rows.map((row) =>
    mapProduct(row, colsByProduct.get(row.id) ?? [], variantsByProduct.get(row.id) ?? []),
  );
}

export const catalogRepo = {
  async listProducts(q: ProductQuery = {}, isAdmin = false): Promise<Paginated<Product>> {
    await ensureSchema();
    const db = getDb();
    const targetStatus = isAdmin && q.status ? q.status : 'active';
    const rows = await db.query<ProductRow>('SELECT * FROM products WHERE status = ?', [targetStatus]);
    let list = await hydrateProducts(rows);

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
      const col = await this.getCollectionBySlug(q.collection, isAdmin);
      list = list.filter((p) => Boolean(col) && p.collectionIds.includes(col!.id));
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
        list = [...list].sort(
          (a, b) => Number(b.isNew) - Number(a.isNew) || b.createdAt.localeCompare(a.createdAt),
        );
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

    const page = Math.max(1, q.page ?? 1);
    const pageSize = Math.max(1, Math.min(200, q.pageSize ?? 24));
    return {
      items: list.slice((page - 1) * pageSize, page * pageSize),
      total: list.length,
      page,
      pageSize,
    };
  },

  async listAllProductsRaw(): Promise<Product[]> {
    await ensureSchema();
    const db = getDb();
    const rows = await db.query<ProductRow>('SELECT * FROM products');
    return hydrateProducts(rows);
  },

  async getProductBySlug(slug: string, isAdmin = false): Promise<Product | null> {
    await ensureSchema();
    const db = getDb();
    const row = isAdmin
      ? await db.first<ProductRow>(
          `SELECT * FROM products WHERE slug = ? AND status != 'archived' LIMIT 1`,
          [slug],
        )
      : await db.first<ProductRow>(
          `SELECT * FROM products WHERE slug = ? AND status = 'active' LIMIT 1`,
          [slug],
        );
    if (!row) return null;
    const [hydrated] = await hydrateProducts([row]);
    return hydrated ?? null;
  },

  async getProductById(id: string): Promise<Product | null> {
    await ensureSchema();
    const db = getDb();
    const row = await db.first<ProductRow>('SELECT * FROM products WHERE id = ? LIMIT 1', [id]);
    if (!row) return null;
    const [hydrated] = await hydrateProducts([row]);
    return hydrated ?? null;
  },

  async relatedProducts(productId: string, maxItems = 4): Promise<Product[]> {
    const p = await this.getProductById(productId);
    if (!p) return [];
    const active = await this.listProducts({ pageSize: 200 }, false);
    return active.items
      .filter(
        (x) =>
          x.id !== productId &&
          (x.category === p.category || x.collectionIds.some((c) => p.collectionIds.includes(c))),
      )
      .slice(0, maxItems);
  },

  async upsertProduct(product: Product): Promise<Product> {
    await ensureSchema();
    const db = getDb();
    const now = new Date().toISOString();

    await db.execute(
      `INSERT INTO products (
        id, slug, name, subtitle, description, details_json, materials, care,
        price_cents, compare_at_price_cents, category, images_json, tags_json,
        status, limited_edition, edition_size, is_new, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        slug = excluded.slug,
        name = excluded.name,
        subtitle = excluded.subtitle,
        description = excluded.description,
        details_json = excluded.details_json,
        materials = excluded.materials,
        care = excluded.care,
        price_cents = excluded.price_cents,
        compare_at_price_cents = excluded.compare_at_price_cents,
        category = excluded.category,
        images_json = excluded.images_json,
        tags_json = excluded.tags_json,
        status = excluded.status,
        limited_edition = excluded.limited_edition,
        edition_size = excluded.edition_size,
        is_new = excluded.is_new,
        updated_at = excluded.updated_at`,
      [
        product.id,
        product.slug,
        product.name,
        product.subtitle ?? '',
        product.description ?? '',
        JSON.stringify(product.details ?? []),
        product.materials ?? '',
        product.care ?? '',
        Math.round(product.price.amount),
        product.compareAtPrice ? Math.round(product.compareAtPrice.amount) : null,
        product.category,
        JSON.stringify(product.images ?? []),
        JSON.stringify(product.tags ?? []),
        product.status,
        product.limitedEdition ? 1 : 0,
        product.editionSize ?? null,
        product.isNew ? 1 : 0,
        product.createdAt || now,
        product.updatedAt || now,
      ],
    );

    await db.execute('DELETE FROM product_collections WHERE product_id = ?', [product.id]);
    for (const colId of product.collectionIds ?? []) {
      const colExists = await db.first<{ id: string }>(
        'SELECT id FROM collections WHERE id = ? LIMIT 1',
        [colId],
      );
      if (colExists) {
        await db.execute(
          'INSERT OR IGNORE INTO product_collections (product_id, collection_id) VALUES (?, ?)',
          [product.id, colId],
        );
      }
    }

    await db.execute('DELETE FROM product_variants WHERE product_id = ?', [product.id]);
    for (let i = 0; i < product.variants.length; i++) {
      const v = product.variants[i];
      await db.execute(
        `INSERT INTO product_variants (id, product_id, sku, size, color, stock, price_cents, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          v.id,
          product.id,
          v.sku,
          v.size,
          v.color,
          Math.max(0, Math.floor(v.stock)),
          v.price ? Math.round(v.price.amount) : null,
          i,
        ],
      );
    }

    return (await this.getProductById(product.id))!;
  },

  async createProduct(input: Omit<Product, 'id' | 'createdAt' | 'updatedAt'>): Promise<Product> {
    const id = makeId('p');
    const now = new Date().toISOString();
    const baseSlug = slugify(input.slug || input.name) || id.toLowerCase();
    const slugCollision = await this.getProductBySlug(baseSlug, true);
    const finalSlug = slugCollision ? `${baseSlug}-${id.slice(-4)}` : baseSlug;

    const sourceVariants =
      input.variants.length > 0
        ? input.variants
        : [{ id: `${id}-os`, sku: `${id.toUpperCase()}-OS`, size: 'One size', color: 'Black', stock: 0 }];

    const product: Product = {
      ...input,
      id,
      slug: finalSlug,
      variants: sourceVariants.map((v, idx) => ({
        ...v,
        id: (v.id || `${id}-v${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '-'),
      })),
      createdAt: now,
      updatedAt: now,
    };

    return this.upsertProduct(product);
  },

  async updateProduct(id: string, patch: Partial<Product>): Promise<Product | null> {
    const existing = await this.getProductById(id);
    if (!existing) return null;
    const next: Product = {
      ...existing,
      ...patch,
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    };
    return this.upsertProduct(next);
  },

  async deleteProduct(id: string): Promise<boolean> {
    await ensureSchema();
    const db = getDb();
    const res = await db.execute('DELETE FROM products WHERE id = ?', [id]);
    return res.changes > 0;
  },

  async listCollections(isAdmin = false): Promise<Collection[]> {
    await ensureSchema();
    const db = getDb();
    const rows = isAdmin
      ? await db.query<CollectionRow>('SELECT * FROM collections ORDER BY featured DESC, name ASC')
      : await db.query<CollectionRow>(
          `SELECT * FROM collections WHERE status = 'published' ORDER BY featured DESC, name ASC`,
        );

    const counts = await db.query<{ collection_id: string; cnt: number }>(
      `SELECT pc.collection_id, COUNT(*) AS cnt
       FROM product_collections pc
       INNER JOIN products p ON p.id = pc.product_id
       WHERE p.status = 'active'
       GROUP BY pc.collection_id`,
    );
    const countMap = new Map(counts.map((c) => [c.collection_id, Number(c.cnt)]));

    return rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      name: row.name,
      season: row.season,
      description: row.description,
      heroImage: safeJsonParse<ProductImage>(row.hero_image_json, { url: '', alt: row.name }),
      ...(row.mobile_hero_image_json
        ? { mobileHeroImage: safeJsonParse<ProductImage>(row.mobile_hero_image_json, { url: '', alt: row.name }) }
        : {}),
      productCount: countMap.get(row.id) ?? 0,
      status: row.status,
      featured: Boolean(row.featured),
    }));
  },

  async getCollectionBySlug(slug: string, isAdmin = false): Promise<Collection | null> {
    const all = await this.listCollections(isAdmin);
    return all.find((c) => c.slug === slug) ?? null;
  },

  async getCollectionById(id: string): Promise<Collection | null> {
    const all = await this.listCollections(true);
    return all.find((c) => c.id === id) ?? null;
  },

  async upsertCollection(col: Collection): Promise<Collection> {
    await ensureSchema();
    const db = getDb();
    const now = new Date().toISOString();
    await db.execute(
      `INSERT INTO collections (
        id, slug, name, season, description, hero_image_json, mobile_hero_image_json,
        status, featured, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        slug = excluded.slug,
        name = excluded.name,
        season = excluded.season,
        description = excluded.description,
        hero_image_json = excluded.hero_image_json,
        mobile_hero_image_json = excluded.mobile_hero_image_json,
        status = excluded.status,
        featured = excluded.featured,
        updated_at = excluded.updated_at`,
      [
        col.id,
        col.slug,
        col.name,
        col.season ?? '',
        col.description ?? '',
        JSON.stringify(col.heroImage ?? { url: '', alt: col.name }),
        col.mobileHeroImage ? JSON.stringify(col.mobileHeroImage) : null,
        col.status,
        col.featured ? 1 : 0,
        now,
        now,
      ],
    );
    return (await this.getCollectionById(col.id))!;
  },

  async createCollection(input: Omit<Collection, 'id' | 'productCount'>): Promise<Collection> {
    const id = makeId('c');
    const cleanSlug = slugify(input.slug || input.name) || id.toLowerCase();
    return this.upsertCollection({
      ...input,
      id,
      slug: cleanSlug,
      heroImage: {
        url: input.heroImage?.url || '',
        alt: input.heroImage?.alt || input.name,
      },
      productCount: 0,
    });
  },

  async updateCollection(id: string, patch: Partial<Collection>): Promise<Collection | null> {
    const existing = await this.getCollectionById(id);
    if (!existing) return null;
    return this.upsertCollection({
      ...existing,
      ...patch,
      id: existing.id,
    });
  },

  async deleteCollection(id: string): Promise<boolean> {
    await ensureSchema();
    const db = getDb();
    const res = await db.execute('DELETE FROM collections WHERE id = ?', [id]);
    return res.changes > 0;
  },

  async listInventory(params: { lowStockOnly?: boolean; q?: string } = {}): Promise<InventoryItem[]> {
    await ensureSchema();
    const db = getDb();
    const settingsRow = await db.first<{ low_stock_threshold: number }>(
      `SELECT low_stock_threshold FROM store_settings WHERE id = 'store' LIMIT 1`,
    );
    const lowStockThreshold = Number(settingsRow?.low_stock_threshold ?? DEFAULT_SETTINGS.lowStockThreshold);

    const rows = await db.query<{
      variant_id: string;
      product_id: string;
      product_name: string;
      sku: string;
      size: string;
      color: string;
      stock: number;
    }>(
      `SELECT pv.id AS variant_id, pv.product_id, p.name AS product_name, pv.sku, pv.size, pv.color, pv.stock
       FROM product_variants pv
       INNER JOIN products p ON p.id = pv.product_id
       ORDER BY p.name ASC, pv.sort_order ASC`,
    );

    let items: InventoryItem[] = rows.map((r) => ({
      variantId: r.variant_id,
      productId: r.product_id,
      productName: r.product_name,
      sku: r.sku,
      size: r.size,
      color: r.color,
      stock: Number(r.stock),
      lowStockThreshold,
    }));

    if (params.lowStockOnly) {
      items = items.filter((r) => r.stock <= r.lowStockThreshold);
    }
    if (params.q) {
      const t = params.q.toLowerCase();
      items = items.filter((r) => `${r.productName} ${r.sku}`.toLowerCase().includes(t));
    }
    return items;
  },

  async adjustStock(
    variantId: string,
    stock: number,
    actor: { uid: string; email?: string; reason?: string },
  ): Promise<InventoryItem | null> {
    await ensureSchema();
    const db = getDb();
    const cleanStock = Math.max(0, Math.floor(stock));
    const existing = await db.first<{
      id: string;
      product_id: string;
      product_name: string;
      sku: string;
      size: string;
      color: string;
      stock: number;
    }>(
      `SELECT pv.id, pv.product_id, p.name AS product_name, pv.sku, pv.size, pv.color, pv.stock
       FROM product_variants pv
       INNER JOIN products p ON p.id = pv.product_id
       WHERE pv.id = ? LIMIT 1`,
      [variantId],
    );
    if (!existing) return null;

    const now = new Date().toISOString();
    await db.execute('UPDATE product_variants SET stock = ? WHERE id = ?', [cleanStock, variantId]);
    await db.execute('UPDATE products SET updated_at = ? WHERE id = ?', [now, existing.product_id]);
    await db.execute(
      `INSERT INTO inventory_audits (
        id, variant_id, product_id, sku, previous_stock, new_stock, actor_uid, actor_email, reason, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        makeId('aud'),
        variantId,
        existing.product_id,
        existing.sku,
        Number(existing.stock),
        cleanStock,
        actor.uid,
        actor.email ?? null,
        actor.reason ?? 'Admin manual inventory adjustment',
        now,
      ],
    );

    const settingsRow = await db.first<{ low_stock_threshold: number }>(
      `SELECT low_stock_threshold FROM store_settings WHERE id = 'store' LIMIT 1`,
    );
    const lowStockThreshold = Number(settingsRow?.low_stock_threshold ?? DEFAULT_SETTINGS.lowStockThreshold);

    return {
      variantId,
      productId: existing.product_id,
      productName: existing.product_name,
      sku: existing.sku,
      size: existing.size,
      color: existing.color,
      stock: cleanStock,
      lowStockThreshold,
    };
  },

  async findVariantById(variantId: string): Promise<{ product: Product; variant: ProductVariant } | null> {
    await ensureSchema();
    const db = getDb();
    const row = await db.first<{ product_id: string }>(
      'SELECT product_id FROM product_variants WHERE id = ? LIMIT 1',
      [variantId],
    );
    if (!row) return null;
    const product = await this.getProductById(row.product_id);
    if (!product) return null;
    const variant = product.variants.find((v) => v.id === variantId);
    if (!variant) return null;
    return { product, variant };
  },
};
