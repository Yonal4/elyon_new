import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../server';
import { env } from '../server/config/env';
import { CloudflareD1Client, LocalSqliteD1Client, setDbForTesting } from '../server/db/d1';
import { catalogRepo } from '../server/db/repositories/catalogRepo';
import { cmsRepo } from '../server/db/repositories/cmsRepo';
import { commerceRepo } from '../server/db/repositories/commerceRepo';
import { usersRepo } from '../server/db/repositories/usersRepo';
import { ensureSchema } from '../server/db/schema';
import { clearAdminRoleCache, setTokenVerifierForTesting } from '../server/middleware/auth';
import { migrateSnapshotToD1, type FirestoreMigrationSnapshot } from '../scripts/migrate-firestore-to-d1';
import { DEFAULT_SITE_CONTENT } from '../src/content/defaultCms';

let server: Server;
let baseUrl = '';
let localDb: LocalSqliteD1Client;

const ADMIN_TOKEN = 'test-admin-token';
const CUSTOMER_TOKEN = 'test-customer-token';
const OTHER_CUSTOMER_TOKEN = 'test-other-customer-token';

function authHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

before(async () => {
  process.env.NODE_ENV = 'test';
  env.isProd = true;
  env.payment.provider = 'payhere';
  env.payment.payhereMerchantId = '1210001';
  env.payment.payhereMerchantSecret = 'test_payhere_secret_d1';

  localDb = new LocalSqliteD1Client(':memory:');
  setDbForTesting(localDb);
  await ensureSchema(localDb);
  clearAdminRoleCache();

  // Seed admin allowlist record in D1 admins table
  await usersRepo.upsertAdmin('uid-admin-1', 'admin.d1@elyonvoss.example');

  setTokenVerifierForTesting(async (token) => {
    if (token === ADMIN_TOKEN) {
      return { uid: 'uid-admin-1', email: 'admin.d1@elyonvoss.example', email_verified: true };
    }
    if (token === CUSTOMER_TOKEN) {
      return { uid: 'uid-cust-1', email: 'amara.d1@example.com', email_verified: true };
    }
    if (token === OTHER_CUSTOMER_TOKEN) {
      return { uid: 'uid-cust-2', email: 'other.d1@example.com', email_verified: true };
    }
    throw new Error('Invalid test token');
  });

  const app = await createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

after(async () => {
  setTokenVerifierForTesting(null);
  setDbForTesting(null);
  clearAdminRoleCache();
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  localDb?.close();
});

describe('Cloudflare D1 Client, RBAC, CRUD & Complete Checkout Flow', () => {
  it('constructs valid Cloudflare D1 HTTP API requests with normalized bindings', async () => {
    const calls: Array<{ url: string; headers: Record<string, string>; body: { sql: string; params?: unknown[] } }> = [];
    const client = new CloudflareD1Client(
      {
        accountId: 'cf-acc-999',
        databaseId: 'cf-d1-db-888',
        apiToken: 'cf-secret-token',
      },
      (async (url: string | URL, init?: RequestInit) => {
        calls.push({
          url: String(url),
          headers: (init?.headers ?? {}) as Record<string, string>,
          body: JSON.parse(String(init?.body ?? '{}')),
        });
        return new Response(
          JSON.stringify({
            success: true,
            result: [{ results: [{ id: 'p-1', active: 1 }], meta: { changes: 1, last_row_id: 1 } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch,
    );

    const row = await client.first<{ id: string }>(
      'SELECT id FROM products WHERE active = ? AND note IS ?',
      [true, undefined],
    );
    assert.equal(row?.id, 'p-1');
    assert.equal(calls.length, 1);
    assert.equal(
      calls[0].url,
      'https://api.cloudflare.com/client/v4/accounts/cf-acc-999/d1/database/cf-d1-db-888/query',
    );
    assert.equal(calls[0].headers.Authorization, 'Bearer cf-secret-token');
    assert.deepEqual(calls[0].body.params, [1, null]);
  });

  it('enforces Firebase token authentication and D1 admin RBAC', async () => {
    const adminVerify = await fetch(`${baseUrl}/api/v1/auth/verify-session`, {
      method: 'POST',
      headers: authHeaders(ADMIN_TOKEN),
      body: '{}',
    });
    assert.equal(adminVerify.status, 200);
    const adminBody = (await adminVerify.json()) as { role: string; sources: { d1AdminDoc: boolean } };
    assert.equal(adminBody.role, 'admin');
    assert.equal(adminBody.sources.d1AdminDoc, true);

    const custVerify = await fetch(`${baseUrl}/api/v1/auth/verify-session`, {
      method: 'POST',
      headers: authHeaders(CUSTOMER_TOKEN),
      body: '{}',
    });
    assert.equal(custVerify.status, 200);
    const custBody = (await custVerify.json()) as { role: string };
    assert.equal(custBody.role, 'customer');

    const forbiddenCreate = await fetch(`${baseUrl}/api/v1/admin/products`, {
      method: 'POST',
      headers: authHeaders(CUSTOMER_TOKEN),
      body: JSON.stringify({ name: 'Unauthorized Coat', category: 'Outerwear', price: { amount: 1000, currency: 'USD' } }),
    });
    assert.equal(forbiddenCreate.status, 403);
  });

  it('supports D1 collections, products, inventory audits, discounts, CMS draft/publish, and R2 URL reference checks', async () => {
    const colRes = await fetch(`${baseUrl}/api/v1/admin/collections`, {
      method: 'POST',
      headers: authHeaders(ADMIN_TOKEN),
      body: JSON.stringify({
        slug: 'monolith-d1',
        name: 'Monolith D1',
        season: 'Winter 2026',
        description: 'Architectural tailoring',
        heroImage: { url: 'https://media.elyonvoss.example/collections/hero-1.webp', alt: 'Monolith' },
        status: 'published',
        featured: true,
      }),
    });
    assert.equal(colRes.status, 201);
    const col = (await colRes.json()) as { id: string; slug: string };

    const activeProdRes = await fetch(`${baseUrl}/api/v1/admin/products`, {
      method: 'POST',
      headers: authHeaders(ADMIN_TOKEN),
      body: JSON.stringify({
        slug: 'monolith-wool-overcoat-d1',
        name: 'Monolith Overcoat D1',
        subtitle: 'Double-faced wool',
        description: 'Architectural coat',
        category: 'Outerwear',
        price: { amount: 100000, currency: 'USD' },
        collectionIds: [col.id],
        images: [{ url: 'https://media.elyonvoss.example/products/coat-1.webp', alt: 'Coat' }],
        variants: [{ id: 'v-coat-m', sku: 'EV-COAT-M', size: 'M', color: 'Black', stock: 5 }],
        status: 'active',
        limitedEdition: true,
        editionSize: 50,
      }),
    });
    assert.equal(activeProdRes.status, 201);

    const draftProdRes = await fetch(`${baseUrl}/api/v1/admin/products`, {
      method: 'POST',
      headers: authHeaders(ADMIN_TOKEN),
      body: JSON.stringify({
        slug: 'secret-draft-coat',
        name: 'Secret Draft Coat',
        category: 'Outerwear',
        price: { amount: 90000, currency: 'USD' },
        status: 'draft',
      }),
    });
    assert.equal(draftProdRes.status, 201);

    // Public list returns only active products
    const pubListRes = await fetch(`${baseUrl}/api/v1/products`);
    assert.equal(pubListRes.status, 200);
    const pubList = (await pubListRes.json()) as { items: Array<{ slug: string }> };
    assert.equal(pubList.items.some((p) => p.slug === 'monolith-wool-overcoat-d1'), true);
    assert.equal(pubList.items.some((p) => p.slug === 'secret-draft-coat'), false);

    // Inventory adjustment records audit log
    const adjRes = await fetch(`${baseUrl}/api/v1/admin/inventory/v-coat-m`, {
      method: 'PUT',
      headers: authHeaders(ADMIN_TOKEN),
      body: JSON.stringify({ stock: 6, reason: 'Cycle count' }),
    });
    assert.equal(adjRes.status, 200);
    const audits = await localDb.query<{ previous_stock: number; new_stock: number }>(
      'SELECT previous_stock, new_stock FROM inventory_audits WHERE variant_id = ?',
      ['v-coat-m'],
    );
    assert.equal(audits.length, 1);
    assert.equal(audits[0].previous_stock, 5);
    assert.equal(audits[0].new_stock, 6);

    // Create discount
    const discRes = await fetch(`${baseUrl}/api/v1/admin/discounts`, {
      method: 'POST',
      headers: authHeaders(ADMIN_TOKEN),
      body: JSON.stringify({
        code: 'WELCOME10',
        type: 'percentage',
        value: 10,
        active: true,
      }),
    });
    assert.equal(discRes.status, 201);

    // Update store settings
    const setRes = await fetch(`${baseUrl}/api/v1/admin/settings`, {
      method: 'PATCH',
      headers: authHeaders(ADMIN_TOKEN),
      body: JSON.stringify({ taxRate: 0.2, lowStockThreshold: 3 }),
    });
    assert.equal(setRes.status, 200);

    // Save CMS draft and publish to D1 preserving R2 hero URL
    const draftCms = {
      ...DEFAULT_SITE_CONTENT,
      id: 'draft' as const,
      heroes: [
        {
          ...DEFAULT_SITE_CONTENT.heroes[0],
          titleLine1: 'D1 Winter Atelier',
          image: {
            desktopUrl: 'https://media.elyonvoss.example/cms/hero/winter.webp',
            mobileUrl: 'https://media.elyonvoss.example/cms/hero/winter-m.webp',
            alt: 'Winter Atelier',
          },
        },
      ],
    };
    const putDraftRes = await fetch(`${baseUrl}/api/v1/admin/cms/draft`, {
      method: 'PUT',
      headers: authHeaders(ADMIN_TOKEN),
      body: JSON.stringify(draftCms),
    });
    assert.equal(putDraftRes.status, 200);

    const publishRes = await fetch(`${baseUrl}/api/v1/admin/cms/publish`, {
      method: 'POST',
      headers: authHeaders(ADMIN_TOKEN),
      body: '{}',
    });
    assert.equal(publishRes.status, 200);

    const pubCmsRes = await fetch(`${baseUrl}/api/v1/cms/published`);
    const pubCms = (await pubCmsRes.json()) as { heroes: Array<{ titleLine1: string; image: { desktopUrl: string } }> };
    assert.equal(pubCms.heroes[0].titleLine1, 'D1 Winter Atelier');
    assert.equal(pubCms.heroes[0].image.desktopUrl, 'https://media.elyonvoss.example/cms/hero/winter.webp');

    // Reference check detects D1 product, collection, and CMS R2 URLs
    const { refsByUrl } = await cmsRepo.fetchAllMediaReferences();
    assert.equal(refsByUrl.has('https://media.elyonvoss.example/products/coat-1.webp'), true);
    assert.equal(refsByUrl.has('https://media.elyonvoss.example/collections/hero-1.webp'), true);
    assert.equal(refsByUrl.has('https://media.elyonvoss.example/cms/hero/winter.webp'), true);
  });

  it('executes complete checkout, server price authority, payment verification, stock decrement, and webhook deduplication', async () => {
    // 1. Update profile & save shipping address
    const profRes = await fetch(`${baseUrl}/api/v1/account/profile`, {
      method: 'PATCH',
      headers: authHeaders(CUSTOMER_TOKEN),
      body: JSON.stringify({ firstName: 'Amara', lastName: 'Okafor', marketingOptIn: true }),
    });
    assert.equal(profRes.status, 200);

    const addrRes = await fetch(`${baseUrl}/api/v1/account/addresses`, {
      method: 'POST',
      headers: authHeaders(CUSTOMER_TOKEN),
      body: JSON.stringify({
        firstName: 'Amara',
        lastName: 'Okafor',
        line1: '10 Galle Road',
        city: 'Colombo',
        region: 'WP',
        postalCode: '00300',
        country: 'LK',
      }),
    });
    assert.equal(addrRes.status, 200);

    // 2. Guest cart merge + discount code
    const mergeRes = await fetch(`${baseUrl}/api/v1/cart/merge`, {
      method: 'POST',
      headers: authHeaders(CUSTOMER_TOKEN),
      body: JSON.stringify({
        items: [{ variantId: 'v-coat-m', quantity: 2 }],
        discountCode: 'WELCOME10',
      }),
    });
    assert.equal(mergeRes.status, 200);
    const cart = (await mergeRes.json()) as {
      items: Array<{ quantity: number }>;
      subtotal: { amount: number };
      discount: { amount: number };
      discountCode?: string;
    };
    assert.equal(cart.items.length, 1);
    assert.equal(cart.items[0].quantity, 2);
    assert.equal(cart.subtotal.amount, 200000);
    assert.equal(cart.discount.amount, 20000);
    assert.equal(cart.discountCode, 'WELCOME10');

    // 3. Create pending order from D1 cart
    const orderRes = await fetch(`${baseUrl}/api/v1/orders`, {
      method: 'POST',
      headers: authHeaders(CUSTOMER_TOKEN),
      body: JSON.stringify({
        email: 'amara.d1@example.com',
        shippingMethodId: 'ship-express',
        shippingAddress: {
          firstName: 'Amara',
          lastName: 'Okafor',
          line1: '10 Galle Road',
          city: 'Colombo',
          region: 'WP',
          postalCode: '00300',
          country: 'LK',
        },
        billingAddress: {
          firstName: 'Amara',
          lastName: 'Okafor',
          line1: '10 Galle Road',
          city: 'Colombo',
          region: 'WP',
          postalCode: '00300',
          country: 'LK',
        },
      }),
    });
    assert.equal(orderRes.status, 201);
    const order = (await orderRes.json()) as {
      id: string;
      number: string;
      status: string;
      paymentStatus: string;
      total: { amount: number };
    };
    assert.equal(order.status, 'pending');
    assert.equal(order.paymentStatus, 'unpaid');
    // Subtotal 200000 - discount 20000 = 180000 -> express shipping LK 3000 -> tax 20% of 180000 = 36000 -> total 219000
    assert.equal(order.total.amount, 219000);

    // Another customer cannot read or pay for this order
    const otherRead = await fetch(`${baseUrl}/api/v1/orders/${order.id}`, {
      headers: { Authorization: `Bearer ${OTHER_CUSTOMER_TOKEN}` },
    });
    assert.equal(otherRead.status, 403);

    const otherPay = await fetch(`${baseUrl}/api/v1/orders/${order.id}/payment-session`, {
      method: 'POST',
      headers: authHeaders(OTHER_CUSTOMER_TOKEN),
      body: '{}',
    });
    assert.equal(otherPay.status, 403);

    // Admin cannot mark unpaid order as shipped
    const unpaidFulfill = await fetch(`${baseUrl}/api/v1/admin/orders/${order.id}/status`, {
      method: 'PATCH',
      headers: authHeaders(ADMIN_TOKEN),
      body: JSON.stringify({ status: 'shipped', trackingNumber: 'EVT999' }),
    });
    assert.equal(unpaidFulfill.status, 422);

    // 4. Open payment session; tampered client amountMinor=100 must be ignored in favor of D1 order.total.amount (219000)
    const payRes = await fetch(`${baseUrl}/api/v1/orders/${order.id}/payment-session`, {
      method: 'POST',
      headers: authHeaders(CUSTOMER_TOKEN),
      body: JSON.stringify({ amountMinor: 100 }),
    });
    assert.equal(payRes.status, 200);
    const paySession = (await payRes.json()) as {
      provider: string;
      formFields?: { amount: string };
    };
    assert.equal(paySession.provider, 'payhere');
    assert.equal(paySession.formFields?.amount, '2190.00');

    // 5. Reject tampered webhook
    const badWebhook = await fetch(`${baseUrl}/api/v1/webhooks/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        merchant_id: '1210001',
        order_id: order.id,
        payhere_amount: '2190.00',
        payhere_currency: 'USD',
        status_code: '2',
        payment_id: 'ph_tx_d1_1',
        md5sig: 'BADSIG',
      }),
    });
    assert.equal(badWebhook.status, 400);

    // 6. Valid signed PayHere webhook finalizes order, decrements stock, increments customer & discount stats
    const md5 = (s: string) => crypto.createHash('md5').update(s, 'utf8').digest('hex').toUpperCase();
    const validSig = md5(`1210001${order.id}2190.00USD2${md5('test_payhere_secret_d1')}`);
    const webhookPayload = {
      merchant_id: '1210001',
      order_id: order.id,
      payhere_amount: '2190.00',
      payhere_currency: 'USD',
      status_code: '2',
      payment_id: 'ph_tx_d1_1',
      md5sig: validSig,
    };

    const goodWebhook = await fetch(`${baseUrl}/api/v1/webhooks/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(webhookPayload),
    });
    assert.equal(goodWebhook.status, 200);

    // Replay same webhook -> must deduplicate without double-decrementing stock
    const replayWebhook = await fetch(`${baseUrl}/api/v1/webhooks/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(webhookPayload),
    });
    assert.equal(replayWebhook.status, 200);
    const replayBody = (await replayWebhook.json()) as { deduplicated?: boolean };
    assert.equal(replayBody.deduplicated, true);

    // Verify order status, variant stock (6 -> 4), customer stats, discount usage, and analytics
    const paidOrderRes = await fetch(`${baseUrl}/api/v1/orders/${order.id}`, {
      headers: { Authorization: `Bearer ${CUSTOMER_TOKEN}` },
    });
    const paidOrder = (await paidOrderRes.json()) as { status: string; paymentStatus: string };
    assert.equal(paidOrder.status, 'paid');
    assert.equal(paidOrder.paymentStatus, 'paid');

    const updatedProd = await catalogRepo.getProductBySlug('monolith-wool-overcoat-d1', false);
    assert.equal(updatedProd?.variants[0].stock, 4);

    const customerProfile = await usersRepo.getUserById('uid-cust-1');
    assert.equal(customerProfile?.ordersCount, 1);
    assert.equal(customerProfile?.totalSpent.amount, 219000);

    const usedDiscount = await commerceRepo.getDiscountByCode('WELCOME10');
    assert.equal(usedDiscount?.usageCount, 1);

    // 7. Admin fulfills paid order
    const shipRes = await fetch(`${baseUrl}/api/v1/admin/orders/${order.id}/status`, {
      method: 'PATCH',
      headers: authHeaders(ADMIN_TOKEN),
      body: JSON.stringify({ status: 'shipped', trackingNumber: 'EVT888888' }),
    });
    assert.equal(shipRes.status, 200);
    const shippedOrder = (await shipRes.json()) as { status: string; trackingNumber: string };
    assert.equal(shippedOrder.status, 'shipped');
    assert.equal(shippedOrder.trackingNumber, 'EVT888888');

    // 8. Analytics summary reflects paid revenue
    const to = new Date().toISOString().slice(0, 10);
    const from = new Date(Date.now() - 29 * 864e5).toISOString().slice(0, 10);
    const analyticsRes = await fetch(`${baseUrl}/api/v1/admin/analytics/summary?from=${from}&to=${to}`, {
      headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
    });
    assert.equal(analyticsRes.status, 200);
    const analytics = (await analyticsRes.json()) as { orders: number; revenue: { amount: number } };
    assert.equal(analytics.orders, 1);
    assert.equal(analytics.revenue.amount, 219000);
  });

  it('migrates Firestore snapshot to D1 idempotently while preserving R2 image URLs', async () => {
    const migrationDb = new LocalSqliteD1Client(':memory:');
    setDbForTesting(migrationDb);

    const snapshot: FirestoreMigrationSnapshot = {
      admins: [{ uid: 'adm-mig-1', email: 'founder@elyonvoss.example', createdAt: '2026-01-01T00:00:00.000Z' }],
      users: [
        {
          id: 'cust-mig-1',
          email: 'lucien@example.com',
          firstName: 'Lucien',
          lastName: 'Marchetti',
          addresses: [
            {
              id: 'addr-mig-1',
              firstName: 'Lucien',
              lastName: 'Marchetti',
              line1: '14 Rue Saint-Honoré',
              city: 'Paris',
              region: 'IDF',
              postalCode: '75001',
              country: 'FR',
            },
          ],
          marketingOptIn: true,
          ordersCount: 1,
          totalSpent: { amount: 148000, currency: 'USD' },
          createdAt: '2026-02-01T10:00:00.000Z',
          role: 'customer',
        },
      ],
      carts: [{ userId: 'cust-mig-1', items: [{ variantId: 'var-mig-1', quantity: 1 }], discountCode: 'VIP10' }],
      collections: [
        {
          id: 'col-mig-1',
          slug: 'atelier-archive',
          name: 'Atelier Archive',
          season: 'AW26',
          description: 'Migrated collection',
          heroImage: { url: 'https://media.elyonvoss.example/collections/2026-12/archive.webp', alt: 'Archive' },
          productCount: 1,
          status: 'published',
          featured: true,
        },
      ],
      products: [
        {
          id: 'prod-mig-1',
          slug: 'atelier-silk-coat',
          name: 'Atelier Silk Coat',
          subtitle: 'Migrated garment',
          description: 'Hand finished',
          details: ['Made in Paris'],
          materials: '100% Silk',
          care: 'Dry clean',
          price: { amount: 120000, currency: 'USD' },
          category: 'Outerwear',
          collectionIds: ['col-mig-1'],
          images: [{ url: 'https://media.elyonvoss.example/products/2026-12/silk-coat.webp', alt: 'Silk Coat' }],
          variants: [{ id: 'var-mig-1', sku: 'EV-MIG-1', size: 'L', color: 'Black', stock: 9 }],
          tags: ['silk'],
          status: 'active',
          limitedEdition: true,
          editionSize: 25,
          isNew: true,
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-01T00:00:00.000Z',
        },
      ],
      orders: [
        {
          id: 'ord-mig-1',
          number: 'EV-90001',
          customerId: 'cust-mig-1',
          email: 'lucien@example.com',
          status: 'delivered',
          paymentStatus: 'paid',
          lines: [
            {
              productId: 'prod-mig-1',
              variantId: 'var-mig-1',
              name: 'Atelier Silk Coat',
              size: 'L',
              color: 'Black',
              image: { url: 'https://media.elyonvoss.example/products/2026-12/silk-coat.webp', alt: 'Silk Coat' },
              quantity: 1,
              unitPrice: { amount: 120000, currency: 'USD' },
            },
          ],
          shippingAddress: {
            firstName: 'Lucien',
            lastName: 'Marchetti',
            line1: '14 Rue Saint-Honoré',
            city: 'Paris',
            region: 'IDF',
            postalCode: '75001',
            country: 'FR',
          },
          billingAddress: {
            firstName: 'Lucien',
            lastName: 'Marchetti',
            line1: '14 Rue Saint-Honoré',
            city: 'Paris',
            region: 'IDF',
            postalCode: '75001',
            country: 'FR',
          },
          shippingMethod: 'Express',
          subtotal: { amount: 120000, currency: 'USD' },
          discount: { amount: 0, currency: 'USD' },
          shipping: { amount: 0, currency: 'USD' },
          tax: { amount: 24000, currency: 'USD' },
          total: { amount: 144000, currency: 'USD' },
          placedAt: '2026-04-01T12:00:00.000Z',
        },
      ],
      inventoryAudits: [
        {
          id: 'aud-mig-1',
          variantId: 'var-mig-1',
          productId: 'prod-mig-1',
          sku: 'EV-MIG-1',
          previousStock: 10,
          newStock: 9,
          actorUid: 'adm-mig-1',
          reason: 'Order EV-90001',
          createdAt: '2026-04-01T12:01:00.000Z',
        },
      ],
      discounts: [
        {
          id: 'VIP10',
          code: 'VIP10',
          type: 'percentage',
          value: 10,
          usageCount: 3,
          startsAt: '2026-01-01T00:00:00.000Z',
          active: true,
        },
      ],
      settings: {
        storeName: 'ELYON VOSS',
        supportEmail: 'concierge@elyonvoss.example',
        currency: 'USD',
        freeShippingThreshold: { amount: 50000, currency: 'USD' },
        taxRate: 0.2,
        lowStockThreshold: 4,
        maintenanceMode: false,
      },
      cmsDraft: {
        ...DEFAULT_SITE_CONTENT,
        id: 'draft',
        heroes: [
          {
            ...DEFAULT_SITE_CONTENT.heroes[0],
            image: {
              desktopUrl: 'https://media.elyonvoss.example/cms/hero/mig-draft.webp',
              alt: 'Hero Draft',
            },
          },
        ],
      },
      cmsPublished: {
        ...DEFAULT_SITE_CONTENT,
        id: 'published',
        heroes: [
          {
            ...DEFAULT_SITE_CONTENT.heroes[0],
            image: {
              desktopUrl: 'https://media.elyonvoss.example/cms/hero/mig-live.webp',
              alt: 'Hero Live',
            },
          },
        ],
      },
      mediaAssets: [
        {
          id: 'media-mig-1',
          url: 'https://media.elyonvoss.example/products/2026-12/silk-coat.webp',
          name: 'silk-coat.webp',
          contentType: 'image/webp',
          sizeBytes: 42100,
          variant: 'general',
          storageProvider: 'cloudflare_r2',
          storageKey: 'products/2026-12/silk-coat.webp',
          createdAt: '2026-03-01T00:00:00.000Z',
        },
      ],
    };

    try {
      const dryReport = await migrateSnapshotToD1(snapshot, { dryRun: true });
      assert.equal(dryReport.dryRun, true);
      assert.equal(dryReport.sourceCounts.products, 1);

      const firstRun = await migrateSnapshotToD1(snapshot, { dryRun: false });
      assert.equal(firstRun.verifiedDbCounts.admins, 1);
      assert.equal(firstRun.verifiedDbCounts.users, 1);
      assert.equal(firstRun.verifiedDbCounts.collections, 1);
      assert.equal(firstRun.verifiedDbCounts.products, 1);
      assert.equal(firstRun.verifiedDbCounts.orders, 1);
      assert.equal(firstRun.verifiedDbCounts.inventoryAudits, 1);
      assert.equal(firstRun.verifiedDbCounts.discounts, 1);
      assert.equal(firstRun.verifiedDbCounts.cmsDocuments, 2);
      assert.equal(firstRun.verifiedDbCounts.mediaAssets, 1);

      // Idempotent second run produces identical counts without error
      const secondRun = await migrateSnapshotToD1(snapshot, { dryRun: false });
      assert.deepEqual(secondRun.verifiedDbCounts, firstRun.verifiedDbCounts);

      const migratedProd = await catalogRepo.getProductById('prod-mig-1');
      assert.equal(
        migratedProd?.images[0]?.url,
        'https://media.elyonvoss.example/products/2026-12/silk-coat.webp',
      );
      const migratedCms = await cmsRepo.getDocument('published');
      assert.equal(
        migratedCms?.heroes[0]?.image.desktopUrl,
        'https://media.elyonvoss.example/cms/hero/mig-live.webp',
      );
      const migratedCart = await commerceRepo.hydrateCartForUser('cust-mig-1');
      assert.equal(migratedCart.items.length, 1);
      assert.equal(migratedCart.discountCode, 'VIP10');
    } finally {
      migrationDb.close();
      setDbForTesting(localDb);
    }
  });
});
