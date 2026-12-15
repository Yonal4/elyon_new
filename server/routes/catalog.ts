import { Router, type Request } from 'express';
import { z } from 'zod';
import { catalogRepo } from '../db/repositories/catalogRepo';
import { commerceRepo } from '../db/repositories/commerceRepo';
import { requireAdmin, requireAuth, verifyBearerToken } from '../middleware/auth';
import { strictLimiter } from '../middleware/security';
import { seedCollections, seedDiscounts, seedProducts, seedSettings } from '../../src/mockdata/seed';
import type { ProductStatus } from '../../src/types/models';

export const catalogRouter = Router();

async function isRequestAdmin(req: Request): Promise<boolean> {
  try {
    const verified = await verifyBearerToken(req.headers.authorization);
    return verified?.user.role === 'admin';
  } catch {
    return false;
  }
}

const moneySchema = z.object({
  amount: z.number().int().nonnegative().max(100_000_000),
  currency: z.literal('USD').default('USD'),
});

const productImageSchema = z.object({
  url: z.string().min(1).max(8192),
  alt: z.string().max(300).default(''),
});

const variantSchema = z.object({
  id: z.string().min(1).max(128).optional(),
  sku: z.string().min(1).max(128),
  size: z.string().min(1).max(40),
  color: z.string().min(1).max(40),
  stock: z.number().int().min(0).max(1_000_000),
  price: moneySchema.optional(),
});

const createProductSchema = z.object({
  slug: z.string().max(160).default(''),
  name: z.string().min(1).max(160),
  subtitle: z.string().max(300).default(''),
  description: z.string().max(8000).default(''),
  details: z.array(z.string().max(300)).max(25).default([]),
  materials: z.string().max(1000).default(''),
  care: z.string().max(1000).default(''),
  price: moneySchema,
  compareAtPrice: moneySchema.optional(),
  category: z.string().min(1).max(80),
  collectionIds: z.array(z.string().max(128)).max(25).default([]),
  images: z.array(productImageSchema).max(20).default([]),
  variants: z.array(variantSchema).max(100).default([]),
  tags: z.array(z.string().max(60)).max(30).default([]),
  status: z.enum(['draft', 'active', 'archived']).default('draft'),
  limitedEdition: z.boolean().default(false),
  editionSize: z.number().int().positive().max(100_000).optional(),
  isNew: z.boolean().default(false),
});

const updateProductSchema = createProductSchema.partial();

const createCollectionSchema = z.object({
  slug: z.string().max(160).default(''),
  name: z.string().min(1).max(160),
  season: z.string().max(80).default(''),
  description: z.string().max(4000).default(''),
  heroImage: productImageSchema.default({ url: '', alt: '' }),
  mobileHeroImage: productImageSchema.optional(),
  status: z.enum(['draft', 'published']).default('draft'),
  featured: z.boolean().default(false),
});

const updateCollectionSchema = createCollectionSchema.partial();

const adjustInventorySchema = z.object({
  stock: z.number().int().min(0).max(1_000_000),
  reason: z.string().max(240).optional(),
});

catalogRouter.get('/products', async (req, res) => {
  const admin = await isRequestAdmin(req);
  const rawStatus = typeof req.query.status === 'string' ? req.query.status : undefined;
  const status: ProductStatus | undefined =
    admin && (rawStatus === 'active' || rawStatus === 'draft' || rawStatus === 'archived')
      ? rawStatus
      : undefined;

  const page = req.query.page ? Number(req.query.page) : undefined;
  const pageSize = req.query.pageSize ? Number(req.query.pageSize) : undefined;
  const minPrice = req.query.minPrice !== undefined ? Number(req.query.minPrice) : undefined;
  const maxPrice = req.query.maxPrice !== undefined ? Number(req.query.maxPrice) : undefined;

  const result = await catalogRepo.listProducts(
    {
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
      category: typeof req.query.category === 'string' ? req.query.category : undefined,
      collection: typeof req.query.collection === 'string' ? req.query.collection : undefined,
      size: typeof req.query.size === 'string' ? req.query.size : undefined,
      color: typeof req.query.color === 'string' ? req.query.color : undefined,
      minPrice: Number.isFinite(minPrice) ? minPrice : undefined,
      maxPrice: Number.isFinite(maxPrice) ? maxPrice : undefined,
      limitedOnly: req.query.limitedOnly === 'true' || req.query.limitedOnly === '1',
      sort:
        req.query.sort === 'featured' ||
        req.query.sort === 'newest' ||
        req.query.sort === 'price-asc' ||
        req.query.sort === 'price-desc'
          ? req.query.sort
          : undefined,
      status,
      page: Number.isFinite(page) ? page : undefined,
      pageSize: Number.isFinite(pageSize) ? pageSize : undefined,
    },
    admin,
  );
  res.json(result);
});

catalogRouter.get('/products/slug/:slug', async (req, res) => {
  const admin = await isRequestAdmin(req);
  const product = await catalogRepo.getProductBySlug(String(req.params.slug || ''), admin);
  if (!product) {
    res.status(404).json({ code: 'not_found', message: 'Product not found.' });
    return;
  }
  res.json(product);
});

catalogRouter.get('/products/:id/related', async (req, res) => {
  const limitRaw = Number(req.query.limit ?? 4);
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(20, limitRaw)) : 4;
  const related = await catalogRepo.relatedProducts(String(req.params.id || ''), limit);
  res.json(related);
});

catalogRouter.get('/products/:id', async (req, res) => {
  const admin = await isRequestAdmin(req);
  const product = await catalogRepo.getProductById(String(req.params.id || ''));
  if (!product || (!admin && product.status !== 'active')) {
    res.status(404).json({ code: 'not_found', message: 'Product not found.' });
    return;
  }
  res.json(product);
});

catalogRouter.get('/collections', async (req, res) => {
  const admin = await isRequestAdmin(req);
  const list = await catalogRepo.listCollections(admin);
  res.json(list);
});

catalogRouter.get('/collections/slug/:slug', async (req, res) => {
  const admin = await isRequestAdmin(req);
  const col = await catalogRepo.getCollectionBySlug(String(req.params.slug || ''), admin);
  if (!col) {
    res.status(404).json({ code: 'not_found', message: 'Collection not found.' });
    return;
  }
  res.json(col);
});

catalogRouter.post('/admin/products', strictLimiter, requireAuth, requireAdmin, async (req, res) => {
  const parsed = createProductSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({
      code: 'validation_error',
      message: 'Invalid product details.',
      fields: Object.fromEntries(parsed.error.issues.map((i) => [i.path.join('.') || 'form', i.message])),
    });
    return;
  }
  const created = await catalogRepo.createProduct({
    ...parsed.data,
    variants: parsed.data.variants.map((v, idx) => ({
      ...v,
      id: v.id || `v-${idx + 1}`,
    })),
  });
  res.status(201).json(created);
});

catalogRouter.patch('/admin/products/:id', strictLimiter, requireAuth, requireAdmin, async (req, res) => {
  const parsed = updateProductSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({
      code: 'validation_error',
      message: 'Invalid product update.',
      fields: Object.fromEntries(parsed.error.issues.map((i) => [i.path.join('.') || 'form', i.message])),
    });
    return;
  }
  const updated = await catalogRepo.updateProduct(String(req.params.id || ''), parsed.data as never);
  if (!updated) {
    res.status(404).json({ code: 'not_found', message: 'Product not found.' });
    return;
  }
  res.json(updated);
});

catalogRouter.delete('/admin/products/:id', strictLimiter, requireAuth, requireAdmin, async (req, res) => {
  const deleted = await catalogRepo.deleteProduct(String(req.params.id || ''));
  if (!deleted) {
    res.status(404).json({ code: 'not_found', message: 'Product not found.' });
    return;
  }
  res.status(204).end();
});

catalogRouter.post('/admin/collections', strictLimiter, requireAuth, requireAdmin, async (req, res) => {
  const parsed = createCollectionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ code: 'validation_error', message: 'Invalid collection details.' });
    return;
  }
  const created = await catalogRepo.createCollection(parsed.data);
  res.status(201).json(created);
});

catalogRouter.patch('/admin/collections/:id', strictLimiter, requireAuth, requireAdmin, async (req, res) => {
  const parsed = updateCollectionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ code: 'validation_error', message: 'Invalid collection update.' });
    return;
  }
  const updated = await catalogRepo.updateCollection(String(req.params.id || ''), parsed.data);
  if (!updated) {
    res.status(404).json({ code: 'not_found', message: 'Collection not found.' });
    return;
  }
  res.json(updated);
});

catalogRouter.delete('/admin/collections/:id', strictLimiter, requireAuth, requireAdmin, async (req, res) => {
  const deleted = await catalogRepo.deleteCollection(String(req.params.id || ''));
  if (!deleted) {
    res.status(404).json({ code: 'not_found', message: 'Collection not found.' });
    return;
  }
  res.status(204).end();
});

catalogRouter.get('/admin/inventory', requireAuth, requireAdmin, async (req, res) => {
  const items = await catalogRepo.listInventory({
    lowStockOnly: req.query.lowStockOnly === 'true' || req.query.lowStockOnly === '1',
    q: typeof req.query.q === 'string' ? req.query.q : undefined,
  });
  res.json(items);
});

catalogRouter.put('/admin/inventory/:variantId', strictLimiter, requireAuth, requireAdmin, async (req, res) => {
  const parsed = adjustInventorySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ code: 'validation_error', message: 'Invalid stock adjustment.' });
    return;
  }
  const updated = await catalogRepo.adjustStock(String(req.params.variantId || ''), parsed.data.stock, {
    uid: req.authUser!.uid,
    email: req.authUser!.email,
    reason: parsed.data.reason,
  });
  if (!updated) {
    res.status(404).json({ code: 'not_found', message: 'Variant not found.' });
    return;
  }
  res.json(updated);
});

catalogRouter.post('/admin/catalog/seed', strictLimiter, requireAuth, requireAdmin, async (_req, res) => {
  const existing = await catalogRepo.listAllProductsRaw();
  if (existing.length > 0) {
    res.json({ seeded: false });
    return;
  }

  for (const col of seedCollections) {
    await catalogRepo.upsertCollection(col);
  }
  for (const prod of seedProducts) {
    await catalogRepo.upsertProduct(prod);
  }
  for (const disc of seedDiscounts) {
    await commerceRepo.upsertDiscount(disc);
  }
  await commerceRepo.updateStoreSettings(seedSettings);
  res.json({ seeded: true });
});
