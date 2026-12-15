/**
 * Non-destructive, idempotent migration script: Firestore -> Cloudflare D1.
 *
 * Reads all collections and documents from either a JSON snapshot (--input <file>)
 * or live Firebase Admin Firestore (+ optional Cloudflare R2 CMS JSON objects),
 * preserves every R2 image URL verbatim, writes idempotently into Cloudflare D1
 * (or local SQLite if D1 REST credentials are unset), and verifies record counts.
 *
 * Usage:
 *   npx tsx scripts/migrate-firestore-to-d1.ts --dry-run
 *   npx tsx scripts/migrate-firestore-to-d1.ts --input ./firestore-export.json
 *   npx tsx scripts/migrate-firestore-to-d1.ts
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { mergeSiteContentWithDefaults } from '../shared/cms';
import { DEFAULT_SETTINGS } from '../shared/pricing';
import { env } from '../server/config/env';
import { getDb, isD1RemoteConfigured } from '../server/db/d1';
import { catalogRepo } from '../server/db/repositories/catalogRepo';
import { cmsRepo } from '../server/db/repositories/cmsRepo';
import { commerceRepo } from '../server/db/repositories/commerceRepo';
import { usersRepo } from '../server/db/repositories/usersRepo';
import { ensureSchema } from '../server/db/schema';
import { r2Storage } from '../server/services/r2Storage';
import type {
  Collection,
  Customer,
  Discount,
  MediaAsset,
  Order,
  Product,
  SiteContent,
  StoreSettings,
} from '../src/types/models';

export interface InventoryAuditRecord {
  id: string;
  variantId: string;
  productId: string;
  sku: string;
  previousStock: number;
  newStock: number;
  actorUid: string;
  actorEmail?: string;
  reason?: string;
  createdAt: string;
}

export interface FirestoreCartSnapshot {
  userId: string;
  items: Array<{ variantId: string; quantity: number }>;
  discountCode?: string;
}

export interface FirestoreMigrationSnapshot {
  admins: Array<{ uid: string; email: string; createdAt?: string }>;
  users: Customer[];
  carts: FirestoreCartSnapshot[];
  collections: Collection[];
  products: Product[];
  orders: Order[];
  inventoryAudits: InventoryAuditRecord[];
  discounts: Discount[];
  settings?: StoreSettings | null;
  cmsDraft?: Partial<SiteContent> | null;
  cmsPublished?: Partial<SiteContent> | null;
  mediaAssets: MediaAsset[];
}

export interface MigrationReport {
  dryRun: boolean;
  targetDriver: 'cloudflare_d1' | 'local_sqlite';
  sourceCounts: Record<string, number>;
  migratedCounts: Record<string, number>;
  verifiedDbCounts: Record<string, number>;
  warnings: string[];
}

async function readLiveFirestoreSnapshot(): Promise<FirestoreMigrationSnapshot> {
  if (!env.firebase.projectId) {
    throw new Error('Firebase projectId is not configured. Provide --input <snapshot.json> or configure firebase-applet-config.json.');
  }

  const app = getApps().length ? getApp() : initializeApp({ projectId: env.firebase.projectId });
  const fsDb = env.firebase.databaseId
    ? getFirestore(app, env.firebase.databaseId)
    : getFirestore(app);

  const [
    adminsSnap,
    usersSnap,
    collectionsSnap,
    productsSnap,
    ordersSnap,
    auditsSnap,
    discountsSnap,
    settingsSnap,
    cmsDraftSnap,
    cmsPublishedSnap,
    mediaSnap,
  ] = await Promise.all([
    fsDb.collection('admins').get(),
    fsDb.collection('users').get(),
    fsDb.collection('collections').get(),
    fsDb.collection('products').get(),
    fsDb.collection('orders').get(),
    fsDb.collection('inventoryAudits').get(),
    fsDb.collection('discounts').get(),
    fsDb.doc('settings/store').get(),
    fsDb.doc('cms/draft').get(),
    fsDb.doc('cms/published').get(),
    fsDb.collection('mediaAssets').get(),
  ]);

  const users: Customer[] = [];
  const carts: FirestoreCartSnapshot[] = [];

  for (const userDoc of usersSnap.docs) {
    const data = userDoc.data() as Customer;
    users.push({ ...data, id: data.id || userDoc.id });
    const cartSnap = await fsDb.doc(`users/${userDoc.id}/cart/active`).get();
    if (cartSnap.exists) {
      const cartData = cartSnap.data() as {
        items?: Array<{ variantId?: string; quantity?: number }>;
        discountCode?: string;
      };
      const items = (cartData.items ?? [])
        .filter((i): i is { variantId: string; quantity: number } => Boolean(i.variantId && Number(i.quantity) > 0))
        .map((i) => ({ variantId: i.variantId, quantity: Math.floor(i.quantity) }));
      if (items.length > 0 || cartData.discountCode) {
        carts.push({ userId: userDoc.id, items, discountCode: cartData.discountCode });
      }
    }
  }

  let cmsDraft = cmsDraftSnap.exists ? (cmsDraftSnap.data() as Partial<SiteContent>) : null;
  let cmsPublished = cmsPublishedSnap.exists ? (cmsPublishedSnap.data() as Partial<SiteContent>) : null;

  if (r2Storage.isConfigured()) {
    if (!cmsDraft) {
      cmsDraft = await r2Storage.getJsonObject<Partial<SiteContent>>('cms-data/draft.json').catch(() => null);
    }
    if (!cmsPublished) {
      cmsPublished = await r2Storage.getJsonObject<Partial<SiteContent>>('cms-data/published.json').catch(() => null);
    }
  }

  return {
    admins: adminsSnap.docs.map((d) => {
      const data = d.data() as { email?: string; createdAt?: string };
      return { uid: d.id, email: String(data.email || ''), createdAt: data.createdAt };
    }),
    users,
    carts,
    collections: collectionsSnap.docs.map((d) => ({ ...(d.data() as Collection), id: d.id })),
    products: productsSnap.docs.map((d) => ({ ...(d.data() as Product), id: d.id })),
    orders: ordersSnap.docs.map((d) => ({ ...(d.data() as Order), id: d.id })),
    inventoryAudits: auditsSnap.docs.map((d) => ({ ...(d.data() as InventoryAuditRecord), id: d.id })),
    discounts: discountsSnap.docs.map((d) => ({ ...(d.data() as Discount), id: d.id })),
    settings: settingsSnap.exists ? (settingsSnap.data() as StoreSettings) : null,
    cmsDraft,
    cmsPublished,
    mediaAssets: mediaSnap.docs.map((d) => ({ ...(d.data() as MediaAsset), id: d.id })),
  };
}

export async function migrateSnapshotToD1(
  snapshot: FirestoreMigrationSnapshot,
  opts: { dryRun?: boolean } = {},
): Promise<MigrationReport> {
  const dryRun = Boolean(opts.dryRun);
  const db = getDb();
  const warnings: string[] = [];

  const sourceCounts = {
    admins: snapshot.admins.length,
    users: snapshot.users.length,
    carts: snapshot.carts.length,
    collections: snapshot.collections.length,
    products: snapshot.products.length,
    orders: snapshot.orders.length,
    inventoryAudits: snapshot.inventoryAudits.length,
    discounts: snapshot.discounts.length,
    settings: snapshot.settings ? 1 : 0,
    cmsDocuments: (snapshot.cmsDraft ? 1 : 0) + (snapshot.cmsPublished ? 1 : 0),
    mediaAssets: snapshot.mediaAssets.length,
  };

  const migratedCounts: Record<string, number> = {
    admins: 0,
    users: 0,
    carts: 0,
    collections: 0,
    products: 0,
    orders: 0,
    inventoryAudits: 0,
    discounts: 0,
    settings: 0,
    cmsDocuments: 0,
    mediaAssets: 0,
  };

  if (!dryRun) {
    await ensureSchema(db);

    for (const admin of snapshot.admins) {
      if (!admin.uid || !admin.email) {
        warnings.push(`Skipped invalid admin record: ${JSON.stringify(admin)}`);
        continue;
      }
      await usersRepo.upsertAdmin(admin.uid, admin.email, admin.createdAt);
      migratedCounts.admins++;
    }

    for (const user of snapshot.users) {
      await usersRepo.upsertUserFull(user);
      migratedCounts.users++;
    }

    for (const col of snapshot.collections) {
      await catalogRepo.upsertCollection(col);
      migratedCounts.collections++;
    }

    for (const product of snapshot.products) {
      await catalogRepo.upsertProduct(product);
      migratedCounts.products++;
    }

    for (const discount of snapshot.discounts) {
      await commerceRepo.upsertDiscount(discount);
      migratedCounts.discounts++;
    }

    if (snapshot.settings) {
      await commerceRepo.updateStoreSettings({ ...DEFAULT_SETTINGS, ...snapshot.settings });
      migratedCounts.settings++;
    }

    for (const cart of snapshot.carts) {
      const existingUser = await usersRepo.getUserById(cart.userId);
      if (!existingUser) {
        warnings.push(`Skipped cart for missing user ${cart.userId}`);
        continue;
      }
      await commerceRepo.clearCart(cart.userId);
      await commerceRepo.mergeGuestCart(cart.userId, cart.items, cart.discountCode);
      migratedCounts.carts++;
    }

    for (const order of snapshot.orders) {
      await commerceRepo.upsertOrder(order);
      migratedCounts.orders++;
    }

    for (const audit of snapshot.inventoryAudits) {
      await db.execute(
        `INSERT INTO inventory_audits (
          id, variant_id, product_id, sku, previous_stock, new_stock,
          actor_uid, actor_email, reason, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO NOTHING`,
        [
          audit.id,
          audit.variantId,
          audit.productId,
          audit.sku,
          audit.previousStock,
          audit.newStock,
          audit.actorUid,
          audit.actorEmail ?? null,
          audit.reason ?? null,
          audit.createdAt || new Date().toISOString(),
        ],
      );
      migratedCounts.inventoryAudits++;
    }

    if (snapshot.cmsDraft) {
      await cmsRepo.saveDocument(mergeSiteContentWithDefaults(snapshot.cmsDraft, 'draft'));
      migratedCounts.cmsDocuments++;
    }

    if (snapshot.cmsPublished) {
      await cmsRepo.saveDocument(mergeSiteContentWithDefaults(snapshot.cmsPublished, 'published'));
      migratedCounts.cmsDocuments++;
    }

    for (const asset of snapshot.mediaAssets) {
      await cmsRepo.upsertMediaAsset(asset);
      migratedCounts.mediaAssets++;
    }
  }

  const countTable = async (table: string): Promise<number> => {
    try {
      const row = await db.first<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM ${table}`);
      return Number(row?.cnt ?? 0);
    } catch {
      return 0;
    }
  };

  const verifiedDbCounts = dryRun
    ? {}
    : {
        admins: await countTable('admins'),
        users: await countTable('users'),
        collections: await countTable('collections'),
        products: await countTable('products'),
        orders: await countTable('orders'),
        inventoryAudits: await countTable('inventory_audits'),
        discounts: await countTable('discounts'),
        cmsDocuments: await countTable('cms_documents'),
        mediaAssets: await countTable('media_assets'),
      };

  return {
    dryRun,
    targetDriver: isD1RemoteConfigured() ? 'cloudflare_d1' : db.driver,
    sourceCounts,
    migratedCounts,
    verifiedDbCounts,
    warnings,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const inputIdx = args.indexOf('--input');
  const inputPath = inputIdx >= 0 ? args[inputIdx + 1] : undefined;

  let snapshot: FirestoreMigrationSnapshot;
  if (inputPath) {
    const resolved = path.resolve(process.cwd(), inputPath);
    const raw = await fs.readFile(resolved, 'utf8');
    snapshot = JSON.parse(raw) as FirestoreMigrationSnapshot;
  } else {
    snapshot = await readLiveFirestoreSnapshot();
  }

  const report = await migrateSnapshotToD1(snapshot, { dryRun });
  console.log(JSON.stringify(report, null, 2));
}

const isCli =
  Boolean(process.argv[1]) &&
  (process.argv[1].endsWith('migrate-firestore-to-d1.ts') ||
    process.argv[1].endsWith('migrate-firestore-to-d1.js'));

if (isCli) {
  main().catch((err) => {
    console.error('Migration failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
