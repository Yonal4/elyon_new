import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import sharp from 'sharp';
import { createApp } from '../server';
import { env } from '../server/config/env';
import { resolveServerRole } from '../server/middleware/auth';
import { CustomHmacAdapter } from '../server/payments/adapters/customHmac';
import { PayHereAdapter } from '../server/payments/adapters/payhere';
import { StripeAdapter } from '../server/payments/adapters/stripe';
import { paymentStore } from '../server/payments/store';
import { collectReferencesFromDocs } from '../server/db/repositories/cmsRepo';
import {
  ImageValidationError,
  MAX_IMAGE_UPLOAD_BYTES,
  validateAndSanitizeImage,
} from '../server/services/imageProcessor';
import {
  extractObjectKeyFromUrl,
  generateObjectKey,
  isValidObjectKey,
  R2ConfigurationError,
  R2StorageService,
} from '../server/services/r2Storage';

let server: Server;
let baseUrl = '';

before(async () => {
  process.env.NODE_ENV = 'test';
  env.isProd = true; // avoid spinning up Vite dev server during API tests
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
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

describe('ELYON VOSS Backend API & Security', () => {
  it('returns health status, database driver, mediaStorage state, and security headers without X-Frame-Options', async () => {
    const res = await fetch(`${baseUrl}/api/v1/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      ok: boolean;
      mode: string;
      database: string;
      mediaStorage: string;
    };
    assert.equal(body.ok, true);
    assert.equal(body.mode, 'cloudflare-d1-hybrid');
    assert.ok(body.database === 'local_sqlite' || body.database === 'cloudflare_d1');
    assert.ok(body.mediaStorage === 'unconfigured' || body.mediaStorage === 'cloudflare_r2');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), null);
  });

  it('rejects unauthenticated requests to protected endpoints', async () => {
    const verifyRes = await fetch(`${baseUrl}/api/v1/auth/verify-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(verifyRes.status, 401);

    const payRes = await fetch(`${baseUrl}/api/v1/orders/ord-123/payment-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(payRes.status, 401);

    const refundRes = await fetch(`${baseUrl}/api/v1/admin/orders/ord-123/refund`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amountMinor: 1000, reason: 'Test' }),
    });
    assert.equal(refundRes.status, 401);

    const mediaRes = await fetch(`${baseUrl}/api/v1/admin/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg' },
      body: new Uint8Array([0xff, 0xd8, 0xff]),
    });
    assert.equal(mediaRes.status, 401);

    const mediaDelRes = await fetch(
      `${baseUrl}/api/v1/admin/media?key=${encodeURIComponent('products/2026-12/3f2a1b4c-0000-4000-8000-1234567890ab.jpg')}`,
      { method: 'DELETE' },
    );
    assert.equal(mediaDelRes.status, 401);

    const mediaGetRes = await fetch(`${baseUrl}/api/v1/admin/media`);
    assert.equal(mediaGetRes.status, 401);

    const cmsDraftGetRes = await fetch(`${baseUrl}/api/v1/admin/cms/draft`);
    assert.equal(cmsDraftGetRes.status, 401);

    const cmsDraftPutRes = await fetch(`${baseUrl}/api/v1/admin/cms/draft`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(cmsDraftPutRes.status, 401);

    const cmsPublishRes = await fetch(`${baseUrl}/api/v1/admin/cms/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(cmsPublishRes.status, 401);

    const cleanupRes = await fetch(`${baseUrl}/api/v1/admin/media/cleanup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dryRun: true }),
    });
    assert.equal(cleanupRes.status, 401);

    const cmsPubRes = await fetch(`${baseUrl}/api/v1/cms/published`);
    assert.equal(cmsPubRes.status, 200);
    const cmsPub = (await cmsPubRes.json()) as { id: string; heroes: unknown[]; homeSections: unknown[] };
    assert.equal(cmsPub.id, 'published');
    assert.ok(Array.isArray(cmsPub.heroes) && cmsPub.heroes.length >= 1);
    assert.ok(Array.isArray(cmsPub.homeSections) && cmsPub.homeSections.length >= 1);
  });

  it('returns 404 JSON for missing or traversal media URLs instead of falling through to SPA HTML', async () => {
    const missingRes = await fetch(`${baseUrl}/media/nonexistent-asset-check.jpg`);
    assert.equal(missingRes.status, 404);
    assert.match(missingRes.headers.get('content-type') ?? '', /application\/json/);
    const body = (await missingRes.json()) as { code: string };
    assert.equal(body.code, 'not_found');

    const nestedRes = await fetch(`${baseUrl}/media/nested/secret.jpg`);
    assert.equal(nestedRes.status, 404);
    const nestedBody = (await nestedRes.json()) as { code: string };
    assert.equal(nestedBody.code, 'not_found');

    const rootMediaRes = await fetch(`${baseUrl}/media`);
    assert.equal(rootMediaRes.status, 404);
  });

  it('returns structured JSON 413 for oversized /api requests', async () => {
    const oversized = 'x'.repeat(1_200_000);
    const res = await fetch(`${baseUrl}/api/v1/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test', email: 'a@b.com', topic: 'Test', message: oversized }),
    });
    assert.equal(res.status, 413);
    assert.match(res.headers.get('content-type') ?? '', /application\/json/);
    const body = (await res.json()) as { code: string };
    assert.equal(body.code, 'payload_too_large');
  });

  it('validates contact and newsletter submissions', async () => {
    const badContact = await fetch(`${baseUrl}/api/v1/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '', email: 'not-an-email', topic: 'Order', message: 'hi' }),
    });
    assert.equal(badContact.status, 422);

    const okContact = await fetch(`${baseUrl}/api/v1/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Amara Okafor',
        email: 'amara@example.com',
        topic: 'Order enquiry',
        message: 'Could you share the delivery timeline for Sri Lanka?',
      }),
    });
    assert.equal(okContact.status, 204);

    const badNewsletter = await fetch(`${baseUrl}/api/v1/newsletter`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'invalid' }),
    });
    assert.equal(badNewsletter.status, 422);

    const okNewsletter = await fetch(`${baseUrl}/api/v1/newsletter`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'client@elyonvoss.example' }),
    });
    assert.equal(okNewsletter.status, 204);
  });

  it('rejects unconfigured webhook deliveries with 503', async () => {
    const res = await fetch(`${baseUrl}/api/v1/webhooks/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: 'o-1', status: 'paid' }),
    });
    assert.equal(res.status, 503);
  });
});

describe('Image Validation, Metadata Stripping & Cloudflare R2 Service', () => {
  it('strips EXIF metadata and safely re-encodes JPEG, PNG, WebP, and GIF images', async () => {
    const jpegWithExif = await sharp({
      create: { width: 12, height: 8, channels: 3, background: { r: 20, g: 20, b: 20 } },
    })
      .jpeg()
      .withMetadata({ exif: { IFD0: { ImageDescription: 'SECRET_CAMERA_GPS_SERIAL' } } })
      .toBuffer();

    const metaBefore = await sharp(jpegWithExif).metadata();
    assert.ok(metaBefore.exif, 'input fixture should contain EXIF metadata');

    const sanitizedJpeg = await validateAndSanitizeImage(jpegWithExif, 'image/jpeg');
    assert.equal(sanitizedJpeg.mime, 'image/jpeg');
    assert.equal(sanitizedJpeg.ext, 'jpg');
    assert.equal(sanitizedJpeg.width, 12);
    assert.equal(sanitizedJpeg.height, 8);

    const metaAfter = await sharp(sanitizedJpeg.buffer).metadata();
    assert.equal(metaAfter.exif, undefined, 'EXIF metadata must be stripped');

    const pngBuf = await sharp({
      create: { width: 6, height: 6, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 0.5 } },
    })
      .png()
      .toBuffer();
    const sanitizedPng = await validateAndSanitizeImage(pngBuf, 'image/png');
    assert.equal(sanitizedPng.mime, 'image/png');

    const webpBuf = await sharp({
      create: { width: 6, height: 6, channels: 3, background: { r: 0, g: 255, b: 0 } },
    })
      .webp()
      .toBuffer();
    const sanitizedWebp = await validateAndSanitizeImage(webpBuf, 'image/webp');
    assert.equal(sanitizedWebp.mime, 'image/webp');

    const gifBuf = await sharp({
      create: { width: 4, height: 4, channels: 3, background: { r: 0, g: 0, b: 255 } },
    })
      .gif()
      .toBuffer();
    const sanitizedGif = await validateAndSanitizeImage(gifBuf, 'image/gif');
    assert.equal(sanitizedGif.mime, 'image/gif');
  });

  it('rejects fake signatures, MIME mismatches, and oversized buffers (>5 MB)', async () => {
    const fakeJpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('not-real-jpeg-data-here')]);
    await assert.rejects(
      () => validateAndSanitizeImage(fakeJpg, 'image/jpeg'),
      (err: unknown) => err instanceof ImageValidationError && err.status === 415,
    );

    const validPng = await sharp({
      create: { width: 4, height: 4, channels: 3, background: { r: 1, g: 2, b: 3 } },
    })
      .png()
      .toBuffer();
    await assert.rejects(
      () => validateAndSanitizeImage(validPng, 'image/jpeg'),
      (err: unknown) => err instanceof ImageValidationError && err.code === 'mime_mismatch',
    );

    const tooBig = Buffer.alloc(MAX_IMAGE_UPLOAD_BYTES + 1, 0);
    await assert.rejects(
      () => validateAndSanitizeImage(tooBig, 'image/jpeg'),
      (err: unknown) => err instanceof ImageValidationError && err.status === 413 && err.code === 'payload_too_large',
    );
  });

  it('generates unique R2 object keys, validates keys, and uploads/reads/deletes via S3-compatible client', async () => {
    const key1 = generateObjectKey('products', 'jpg');
    const key2 = generateObjectKey('products', 'jpg');
    assert.notEqual(key1, key2);
    assert.match(key1, /^products\/\d{4}-\d{2}\/[a-f0-9-]{36}\.jpg$/);
    assert.equal(isValidObjectKey(key1), true);
    assert.equal(isValidObjectKey('../secret.jpg'), false);
    assert.equal(isValidObjectKey('/leading-slash.jpg'), false);

    const unconfigured = new R2StorageService({
      accountId: '',
      accessKeyId: '',
      secretAccessKey: '',
      bucketName: '',
      publicBaseUrl: '',
    });
    assert.equal(unconfigured.isConfigured(), false);
    await assert.rejects(
      () => unconfigured.uploadImage({ buffer: Buffer.from([1]), contentType: 'image/jpeg', ext: 'jpg' }),
      (err: unknown) => err instanceof R2ConfigurationError && err.status === 503,
    );

    const objects = new Map<string, { body: Buffer; contentType: string }>();
    const mockS3 = {
      async send(cmd: { constructor: { name: string }; input: Record<string, unknown> }) {
        const name = cmd.constructor.name;
        if (name === 'PutObjectCommand') {
          objects.set(String(cmd.input.Key), {
            body: cmd.input.Body as Buffer,
            contentType: String(cmd.input.ContentType),
          });
          return {};
        }
        if (name === 'HeadObjectCommand') {
          if (!objects.has(String(cmd.input.Key))) {
            const err = new Error('NotFound') as Error & { $metadata?: { httpStatusCode?: number } };
            err.$metadata = { httpStatusCode: 404 };
            throw err;
          }
          return {};
        }
        if (name === 'GetObjectCommand') {
          const entry = objects.get(String(cmd.input.Key));
          if (!entry) {
            const err = new Error('NoSuchKey') as Error & { $metadata?: { httpStatusCode?: number } };
            err.$metadata = { httpStatusCode: 404 };
            throw err;
          }
          return { Body: entry.body };
        }
        if (name === 'ListObjectsV2Command') {
          return {
            Contents: [...objects.keys()].map((k) => ({
              Key: k,
              Size: objects.get(k)!.body.length,
              LastModified: new Date(Date.now() - 120 * 60_000),
            })),
            IsTruncated: false,
          };
        }
        if (name === 'DeleteObjectCommand') {
          objects.delete(String(cmd.input.Key));
          return {};
        }
        return {};
      },
    };

    const r2 = new R2StorageService(
      {
        accountId: 'cfaccount12345',
        accessKeyId: 'ak_test',
        secretAccessKey: 'sk_test',
        bucketName: 'elyon-voss-media',
        publicBaseUrl: 'https://media.elyonvoss.example',
      },
      mockS3,
    );

    assert.equal(r2.isConfigured(), true);
    const stored = await r2.uploadImage({
      buffer: Buffer.from('abc'),
      contentType: 'image/webp',
      ext: 'webp',
      folder: 'collections',
    });
    assert.ok(stored.url.startsWith('https://media.elyonvoss.example/collections/'));
    assert.equal(extractObjectKeyFromUrl(stored.url, 'https://media.elyonvoss.example'), stored.key);
    assert.equal(await r2.exists(stored.key), true);

    const listed = await r2.listObjects();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].key, stored.key);

    await r2.putJsonObject('cms-data/draft.json', { id: 'draft', version: 7 });
    const loadedCms = await r2.getJsonObject<{ id: string; version: number }>('cms-data/draft.json');
    assert.deepEqual(loadedCms, { id: 'draft', version: 7 });
    assert.equal(await r2.getJsonObject('cms-data/published.json'), null);
    assert.equal((await r2.listObjects()).length, 1, 'JSON CMS documents must stay excluded from image cleanup scans');

    await r2.deleteObject(stored.key);
    assert.equal(await r2.exists(stored.key), false);
  });

  it('generates cms/hero R2 keys and detects media references across products, collections, and CMS before deletion', () => {
    const heroDesktopKey = generateObjectKey('cms/hero', 'webp');
    const heroMobileKey = generateObjectKey('cms/hero', 'webp');
    assert.notEqual(heroDesktopKey, heroMobileKey);
    assert.match(heroDesktopKey, /^cms\/hero\/\d{4}-\d{2}\/[a-f0-9-]{36}\.webp$/);

    const refs = collectReferencesFromDocs({
      products: [{ id: 'p-1', data: { name: 'Wool Coat', images: [{ url: 'https://cdn.test/coat.jpg' }] } }],
      collections: [
        {
          id: 'c-1',
          data: {
            name: 'Monolith',
            heroImage: { url: 'https://cdn.test/col-d.jpg' },
            mobileHeroImage: { url: 'https://cdn.test/col-m.jpg' },
          },
        },
      ],
      cmsDraft: {
        heroes: [{ image: { desktopUrl: 'https://cdn.test/hero-draft.jpg', mobileUrl: 'https://cdn.test/hero-draft-m.jpg' } }],
        homeSections: [{ title: 'Atelier', image: { desktopUrl: 'https://cdn.test/sec.jpg', mobileUrl: 'https://cdn.test/sec-m.jpg' } }],
        about: { heroImage: { desktopUrl: 'https://cdn.test/about.jpg' } },
      },
      cmsPublished: {
        heroes: [{ image: { desktopUrl: 'https://cdn.test/hero-live.jpg', mobileUrl: 'https://cdn.test/hero-live-m.jpg' } }],
      },
    });

    assert.equal(refs.has('https://cdn.test/coat.jpg'), true);
    assert.equal(refs.has('https://cdn.test/col-m.jpg'), true);
    assert.equal(refs.has('https://cdn.test/hero-draft.jpg'), true);
    assert.equal(refs.has('https://cdn.test/hero-draft-m.jpg'), true);
    assert.equal(refs.has('https://cdn.test/hero-live.jpg'), true);
    assert.equal(refs.has('https://cdn.test/hero-live-m.jpg'), true);
    assert.equal(refs.get('https://cdn.test/hero-live.jpg')?.[0].source, 'cms_published');
    assert.equal(refs.has('https://cdn.test/sec-m.jpg'), true);
    assert.equal(refs.has('https://cdn.test/about.jpg'), true);
    assert.equal(refs.has('https://cdn.test/unused.jpg'), false);
  });

  it('enforces verified-email requirement for server admin allowlist resolution', async () => {
    const unverified = await resolveServerRole('uid-1', 'teckyo987@gmail.com', false);
    assert.equal(unverified.role, 'customer');

    const verified = await resolveServerRole('uid-1', 'teckyo987@gmail.com', true);
    assert.equal(verified.role, 'admin');
    assert.equal(verified.inEnvAllowlist, true);
  });
});

describe('Payment Provider Adapters & Webhook Verification', () => {
  it('verifies PayHere MD5 signature and rejects tampered webhooks', async () => {
    env.payment.payhereMerchantId = '1210001';
    env.payment.payhereMerchantSecret = 'test_payhere_secret';

    const adapter = new PayHereAdapter();
    assert.equal(adapter.isConfigured(), true);

    const session = await adapter.createCheckoutSession({
      orderId: 'o-ph-1',
      orderNumber: 'EV-10500',
      ownerUid: 'u-1',
      amountMinor: 148000,
      currency: 'USD',
      customerEmail: 'amara@example.com',
      customerName: 'Amara Okafor',
      shippingAddress: {
        firstName: 'Amara',
        lastName: 'Okafor',
        line1: '10 Galle Road',
        city: 'Colombo',
        region: 'WP',
        postalCode: '00300',
        country: 'LK',
      },
      returnUrl: 'https://example.com/checkout/status/o-ph-1',
      cancelUrl: 'https://example.com/checkout/status/o-ph-1',
      notifyUrl: 'https://example.com/api/v1/webhooks/payments',
      idempotencyKey: 'idem-ph-1',
    });
    assert.equal(session.provider, 'payhere');
    assert.match(session.formFields?.hash ?? '', /^[A-F0-9]{32}$/);

    const md5 = (s: string) => crypto.createHash('md5').update(s, 'utf8').digest('hex').toUpperCase();
    const validSig = md5(`1210001o-ph-11480.00USD2${md5('test_payhere_secret')}`);

    const verified = await adapter.verifyWebhook(Buffer.from(''), {}, {
      merchant_id: '1210001',
      order_id: 'o-ph-1',
      payhere_amount: '1480.00',
      payhere_currency: 'USD',
      status_code: '2',
      payment_id: 'ph_tx_99',
      md5sig: validSig,
    });
    assert.equal(verified.paymentStatus, 'paid');
    assert.equal(verified.orderStatus, 'paid');
    assert.equal(verified.transactionId, 'ph_tx_99');

    await assert.rejects(
      () =>
        adapter.verifyWebhook(Buffer.from(''), {}, {
          merchant_id: '1210001',
          order_id: 'o-ph-1',
          payhere_amount: '1480.00',
          payhere_currency: 'USD',
          status_code: '2',
          payment_id: 'ph_tx_99',
          md5sig: 'DEADBEEF',
        }),
      /signature/i,
    );
  });

  it('verifies Stripe HMAC-SHA256 webhooks and blocks tampered signatures', async () => {
    env.payment.stripeSecretKey = 'sk_test_mock';
    env.payment.stripeWebhookSecret = 'whsec_test_12345';

    const adapter = new StripeAdapter();
    const payload = JSON.stringify({
      id: 'evt_stripe_1',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_1',
          payment_intent: 'pi_1',
          amount_total: 54000,
          currency: 'usd',
          metadata: { orderId: 'o-st-1' },
        },
      },
    });
    const t = Math.floor(Date.now() / 1000);
    const sig = crypto
      .createHmac('sha256', 'whsec_test_12345')
      .update(`${t}.${payload}`, 'utf8')
      .digest('hex');

    const verified = await adapter.verifyWebhook(Buffer.from(payload, 'utf8'), {
      'stripe-signature': `t=${t},v1=${sig}`,
    });
    assert.equal(verified.orderId, 'o-st-1');
    assert.equal(verified.paymentStatus, 'paid');

    await assert.rejects(
      () =>
        adapter.verifyWebhook(Buffer.from(payload, 'utf8'), {
          'stripe-signature': `t=${t},v1=${'0'.repeat(64)}`,
        }),
      /signature/i,
    );
  });

  it('blocks private SSRF URLs in custom HMAC adapter and enforces webhook deduplication', async () => {
    env.payment.customApiBaseUrl = 'https://127.0.0.1/payments';
    env.payment.customSecretKey = 'sec';
    env.payment.customWebhookSecret = 'whsec';

    const adapter = new CustomHmacAdapter();
    assert.equal(adapter.isConfigured(), false);

    await paymentStore.applyWebhookEvent({
      eventId: 'evt-dup-1',
      orderId: 'o-dup-1',
      provider: 'custom_hmac',
      paymentStatus: 'paid',
      orderStatus: 'paid',
      transactionId: 'tx-1',
      amountMinor: 10000,
    });
    assert.equal(await paymentStore.hasProcessedWebhook('evt-dup-1'), true);
    assert.equal((await paymentStore.get('o-dup-1'))?.paymentStatus, 'paid');
  });
});
