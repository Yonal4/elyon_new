import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mergeSiteContentWithDefaults, normalizeSiteContent } from '../shared/cms';
import { DEFAULT_SITE_CONTENT } from '../src/content/defaultCms';

function assertFirestoreCmsShape(doc: ReturnType<typeof normalizeSiteContent>, expectedId: 'draft' | 'published') {
  assert.equal(doc.id, expectedId);
  assert.ok(Number.isInteger(doc.version) && doc.version >= 1 && doc.version <= 1000000);
  assert.ok(typeof doc.updatedAt === 'string' && doc.updatedAt.length <= 64);
  if ('publishedAt' in doc) {
    assert.ok(typeof doc.publishedAt === 'string' && doc.publishedAt.length <= 64);
  }
  assert.equal(typeof doc.announcement.enabled, 'boolean');
  assert.ok(doc.announcement.text.length <= 500);
  if ('link' in doc.announcement) {
    assert.ok(typeof doc.announcement.link === 'string' && doc.announcement.link.length <= 500);
  }

  assert.ok(Array.isArray(doc.heroes) && doc.heroes.length <= 5);
  for (const h of doc.heroes) {
    assert.match(h.id, /^[a-zA-Z0-9_-]{1,128}$/);
    assert.ok(h.image.desktopUrl.length <= 32768);
    assert.equal('mobileUrl' in h.image ? typeof h.image.mobileUrl : 'string', 'string');
    if (h.image.mobileUrl !== undefined) {
      assert.ok(h.image.mobileUrl.length <= 32768);
    }
  }

  assert.ok(Array.isArray(doc.homeSections) && doc.homeSections.length <= 20);
  for (const s of doc.homeSections) {
    assert.match(s.id, /^[a-zA-Z0-9_-]{1,128}$/);
    assert.ok(s.description.length <= 2000);
    if ('collectionId' in s) {
      assert.ok(typeof s.collectionId === 'string' && s.collectionId.length >= 1 && s.collectionId.length <= 128);
    }
    if ('maxItems' in s) {
      assert.ok(Number.isInteger(s.maxItems) && s.maxItems! >= 1 && s.maxItems! <= 24);
    }
  }

  const aboutKeys = Object.keys(doc.about).sort();
  assert.equal(aboutKeys.length, 17);
  assert.ok(doc.footer.columns.length <= 4);
}

describe('CMS Normalization & Firestore Rules Compatibility', () => {
  it('normalizes default CMS content for draft and published documents without undefined values', () => {
    const draft = mergeSiteContentWithDefaults(null, 'draft');
    const saved = normalizeSiteContent(draft, 'draft', {
      version: 2,
      updatedAt: '2026-12-14T00:00:00.000Z',
    });
    assertFirestoreCmsShape(saved, 'draft');

    const published = normalizeSiteContent(saved, 'published', {
      version: 3,
      updatedAt: '2026-12-14T00:01:00.000Z',
      publishedAt: '2026-12-14T00:01:00.000Z',
    });
    assertFirestoreCmsShape(published, 'published');
  });

  it('strips empty optional fields and sanitizes dirty admin editor inputs', () => {
    const dirty = JSON.parse(JSON.stringify(DEFAULT_SITE_CONTENT));
    dirty.publishedAt = '';
    dirty.announcement.link = '   ';
    dirty.heroes[0].id = 'bad id with spaces!';
    dirty.heroes[0].secondaryCta = { label: '  ', link: '' };
    dirty.heroes[0].image.mobileUrl = '';
    dirty.homeSections[0].marqueeItems = ['Line 1', '', '   ', 'Line 2'];
    dirty.homeSections[2].collectionId = '';
    dirty.homeSections[1].maxItems = 999;

    const normalized = normalizeSiteContent(dirty, 'draft', { version: 5 });
    assertFirestoreCmsShape(normalized, 'draft');
    assert.equal('publishedAt' in normalized, false);
    assert.equal('link' in normalized.announcement, false);
    assert.equal(normalized.heroes[0].id, 'hero-1');
    assert.equal('secondaryCta' in normalized.heroes[0], false);
    assert.equal('mobileUrl' in normalized.heroes[0].image, false);
    assert.deepEqual(normalized.homeSections[0].marqueeItems, ['Line 1', 'Line 2']);
    assert.equal('collectionId' in normalized.homeSections[2], false);
    assert.equal(normalized.homeSections[1].maxItems, 24);
  });

  it('rejects oversized and small inline raster binary image payloads while permitting HTTPS R2 URLs', () => {
    const oversized = JSON.parse(JSON.stringify(DEFAULT_SITE_CONTENT));
    oversized.heroes[0].image.desktopUrl = `data:image/png;base64,${'A'.repeat(40000)}`;
    assert.throws(() => normalizeSiteContent(oversized, 'draft'), /too large/i);

    const smallPng = JSON.parse(JSON.stringify(DEFAULT_SITE_CONTENT));
    smallPng.heroes[0].image.desktopUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    assert.throws(() => normalizeSiteContent(smallPng, 'draft'), /Inline binary image data/i);

    const smallMobileJpeg = JSON.parse(JSON.stringify(DEFAULT_SITE_CONTENT));
    smallMobileJpeg.heroes[0].image.mobileUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/';
    assert.throws(() => normalizeSiteContent(smallMobileJpeg, 'draft'), /Inline binary image data/i);
  });

  it('preserves Cloudflare R2 desktop and mobile hero URLs through draft save, publish, and storefront refresh', () => {
    const desktopHeroUrl = 'https://media.elyonvoss.example/cms/hero/2026-12/3f2a1b4c-0000-4000-8000-1234567890ab.webp';
    const mobileHeroUrl = 'https://media.elyonvoss.example/cms/hero/2026-12/7c8d9e0f-0000-4000-8000-1234567890cd.webp';

    const edited = JSON.parse(JSON.stringify(DEFAULT_SITE_CONTENT));
    edited.heroes[0].image.desktopUrl = desktopHeroUrl;
    edited.heroes[0].image.mobileUrl = mobileHeroUrl;
    edited.heroes[0].titleLine1 = 'Winter';
    edited.heroes[0].titleLine2 = 'Atelier';

    const savedDraft = normalizeSiteContent(edited, 'draft', {
      version: 4,
      updatedAt: '2026-12-14T08:00:00.000Z',
    });
    assertFirestoreCmsShape(savedDraft, 'draft');
    assert.equal(savedDraft.heroes[0].image.desktopUrl, desktopHeroUrl);
    assert.equal(savedDraft.heroes[0].image.mobileUrl, mobileHeroUrl);

    const published = normalizeSiteContent(savedDraft, 'published', {
      version: 5,
      updatedAt: '2026-12-14T08:01:00.000Z',
      publishedAt: '2026-12-14T08:01:00.000Z',
    });
    assertFirestoreCmsShape(published, 'published');
    assert.equal(published.heroes[0].image.desktopUrl, desktopHeroUrl);
    assert.equal(published.heroes[0].image.mobileUrl, mobileHeroUrl);

    const reloadedStorefront = mergeSiteContentWithDefaults(published, 'published');
    assert.equal(reloadedStorefront.heroes[0].image.desktopUrl, desktopHeroUrl);
    assert.equal(reloadedStorefront.heroes[0].image.mobileUrl, mobileHeroUrl);
    assert.equal(reloadedStorefront.heroes[0].titleLine1, 'Winter');
    assert.equal(reloadedStorefront.heroes[0].titleLine2, 'Atelier');
  });
});
