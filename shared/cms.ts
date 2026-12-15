import { DEFAULT_SITE_CONTENT } from '../src/content/defaultCms';
import type {
  CmsCta,
  CmsHeroSection,
  CmsHomeSection,
  CmsHomeSectionType,
  ResponsiveImage,
  SiteContent,
} from '../src/types/models';

const VALID_SECTION_TYPES: readonly CmsHomeSectionType[] = [
  'marquee',
  'products_grid',
  'editorial_split',
  'collections_showcase',
  'maison_banner',
  'promo_banner',
];

const VALID_PRODUCT_SOURCES = ['curated', 'newest', 'limited', 'all'] as const;
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

export function stripNullAndUndefined<T>(obj: T): T {
  if (Array.isArray(obj)) {
    return obj.map(stripNullAndUndefined) as unknown as T;
  }
  if (obj && typeof obj === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (v !== undefined && v !== null) {
        out[k] = stripNullAndUndefined(v);
      }
    }
    return out as T;
  }
  return obj;
}

function asString(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val : fallback;
}

function asBoundedIsoString(val: unknown, fallback?: string): string | undefined {
  if (typeof val === 'string' && val.trim().length > 0) {
    return val.trim().slice(0, 64);
  }
  return fallback;
}

function assertSafeCmsImageUrl(url: string): void {
  if (!url) return;
  if (url.length > 32768) {
    throw new Error('Image URL is too large. Please upload the image file to Cloudflare R2 instead.');
  }
  if (/^data:/i.test(url) && !/^data:image\/svg\+xml;/i.test(url)) {
    throw new Error('Inline binary image data cannot be stored in CMS content. Please upload the image to Cloudflare R2.');
  }
  if (/["\r\n]/.test(url)) {
    throw new Error('Image URL contains invalid characters.');
  }
}

export function sanitizeResponsiveImage(img: Partial<ResponsiveImage> | null | undefined): ResponsiveImage {
  const desktopUrl = asString(img?.desktopUrl).trim();
  const rawMobile = asString(img?.mobileUrl).trim();
  const mobileUrl = rawMobile ? rawMobile : undefined;
  assertSafeCmsImageUrl(desktopUrl);
  if (mobileUrl) {
    assertSafeCmsImageUrl(mobileUrl);
  }
  return stripNullAndUndefined({
    desktopUrl,
    mobileUrl,
    alt: asString(img?.alt).slice(0, 300),
  });
}

export function sanitizeCta(cta?: Partial<CmsCta> | null): CmsCta | undefined {
  if (!cta || typeof cta !== 'object') return undefined;
  const label = asString(cta.label).trim().slice(0, 100);
  const link = asString(cta.link).trim().slice(0, 500);
  if (!label && !link) return undefined;
  return { label: label || 'Explore', link: link || '/shop' };
}

export function sanitizeHero(h: Partial<CmsHeroSection> | null | undefined, idx: number): CmsHeroSection {
  const rawId = asString(h?.id);
  return stripNullAndUndefined({
    id: SAFE_ID_RE.test(rawId) ? rawId : `hero-${idx + 1}`,
    enabled: Boolean(h?.enabled ?? true),
    eyebrow: asString(h?.eyebrow).slice(0, 120),
    titleLine1: asString(h?.titleLine1).slice(0, 120),
    titleLine2: asString(h?.titleLine2).slice(0, 120),
    subtitle: asString(h?.subtitle).slice(0, 600),
    primaryCta: sanitizeCta(h?.primaryCta) ?? { label: 'Discover', link: '/collections' },
    secondaryCta: sanitizeCta(h?.secondaryCta),
    image: sanitizeResponsiveImage(h?.image),
  });
}

export function sanitizeHomeSection(s: Partial<CmsHomeSection> | null | undefined, idx: number): CmsHomeSection {
  const rawId = asString(s?.id);
  const type: CmsHomeSectionType =
    s?.type && (VALID_SECTION_TYPES as readonly string[]).includes(s.type)
      ? (s.type as CmsHomeSectionType)
      : 'promo_banner';

  const rawProductSource = s?.productSource;
  const productSource =
    typeof rawProductSource === 'string' && (VALID_PRODUCT_SOURCES as readonly string[]).includes(rawProductSource)
      ? (rawProductSource as CmsHomeSection['productSource'])
      : type === 'products_grid'
        ? 'newest'
        : undefined;

  const rawTitleItalic = asString(s?.titleItalic);
  const rawCollectionId = asString(s?.collectionId).trim();

  return stripNullAndUndefined({
    id: SAFE_ID_RE.test(rawId) ? rawId : `sec-${idx + 1}`,
    type,
    enabled: Boolean(s?.enabled ?? true),
    eyebrow: asString(s?.eyebrow).slice(0, 120),
    title: asString(s?.title).slice(0, 240),
    titleItalic: rawTitleItalic ? rawTitleItalic.slice(0, 240) : undefined,
    description: asString(s?.description).slice(0, 1200),
    cta: sanitizeCta(s?.cta),
    theme: s?.theme === 'dark' ? 'dark' : 'light',
    image: s?.image && typeof s.image === 'object' ? sanitizeResponsiveImage(s.image) : undefined,
    marqueeItems: Array.isArray(s?.marqueeItems)
      ? s.marqueeItems
          .filter((x): x is string => typeof x === 'string')
          .map((x) => x.trim().slice(0, 160))
          .filter(Boolean)
          .slice(0, 20)
      : undefined,
    productSource,
    featuredProductIds: Array.isArray(s?.featuredProductIds)
      ? s.featuredProductIds
          .filter((id): id is string => typeof id === 'string' && SAFE_ID_RE.test(id))
          .slice(0, 24)
      : undefined,
    maxItems:
      s?.maxItems !== undefined && s?.maxItems !== null
        ? Math.max(1, Math.min(24, Math.floor(Number(s.maxItems) || 8)))
        : undefined,
    featuredCollectionIds: Array.isArray(s?.featuredCollectionIds)
      ? s.featuredCollectionIds
          .filter((id): id is string => typeof id === 'string' && SAFE_ID_RE.test(id))
          .slice(0, 12)
      : undefined,
    collectionId: rawCollectionId && SAFE_ID_RE.test(rawCollectionId) ? rawCollectionId : undefined,
  });
}

export function normalizeSiteContent(
  raw: Partial<SiteContent> | null | undefined,
  targetId: 'draft' | 'published',
  opts: { version?: number; updatedAt?: string; publishedAt?: string } = {},
): SiteContent {
  const base = clone(DEFAULT_SITE_CONTENT);
  const src = raw ?? {};
  const rawVersion = opts.version ?? Number(src.version);
  const safeVersion = Number.isFinite(rawVersion)
    ? Math.max(1, Math.min(1000000, Math.floor(rawVersion)))
    : 1;

  const updatedAt = asBoundedIsoString(opts.updatedAt ?? src.updatedAt, new Date().toISOString())!;
  const publishedAt = asBoundedIsoString(opts.publishedAt || src.publishedAt);

  const rawAnnouncementLink = asString(src.announcement?.link).trim();
  const rawHeroes = Array.isArray(src.heroes) ? src.heroes.filter((h) => h && typeof h === 'object') : base.heroes;
  const rawSections = Array.isArray(src.homeSections)
    ? src.homeSections.filter((s) => s && typeof s === 'object')
    : base.homeSections;
  const rawColumns = Array.isArray(src.footer?.columns)
    ? src.footer.columns.filter((c) => c && typeof c === 'object')
    : base.footer.columns;

  const merged: SiteContent = {
    id: targetId,
    version: safeVersion,
    updatedAt,
    publishedAt,
    announcement: {
      enabled: Boolean(src.announcement?.enabled ?? base.announcement.enabled),
      text: asString(src.announcement?.text, base.announcement.text).slice(0, 300),
      link: rawAnnouncementLink ? rawAnnouncementLink.slice(0, 500) : undefined,
    },
    heroes: rawHeroes.slice(0, 5).map(sanitizeHero),
    homeSections: rawSections.slice(0, 20).map(sanitizeHomeSection),
    about: {
      heroEyebrow: asString(src.about?.heroEyebrow, base.about.heroEyebrow).slice(0, 120),
      heroTitleLine1: asString(src.about?.heroTitleLine1, base.about.heroTitleLine1).slice(0, 120),
      heroTitleLine2: asString(src.about?.heroTitleLine2, base.about.heroTitleLine2).slice(0, 120),
      heroImage: sanitizeResponsiveImage(src.about?.heroImage ?? base.about.heroImage),
      leadStatement: asString(src.about?.leadStatement, base.about.leadStatement).slice(0, 2000),
      craftEyebrow: asString(src.about?.craftEyebrow, base.about.craftEyebrow).slice(0, 120),
      craftHeading: asString(src.about?.craftHeading, base.about.craftHeading).slice(0, 240),
      craftBody: asString(src.about?.craftBody, base.about.craftBody).slice(0, 2000),
      craftImage: sanitizeResponsiveImage(src.about?.craftImage ?? base.about.craftImage),
      editionEyebrow: asString(src.about?.editionEyebrow, base.about.editionEyebrow).slice(0, 120),
      editionHeading: asString(src.about?.editionHeading, base.about.editionHeading).slice(0, 240),
      editionBody: asString(src.about?.editionBody, base.about.editionBody).slice(0, 2000),
      editionCta: sanitizeCta(src.about?.editionCta) ?? base.about.editionCta,
      editionImage: sanitizeResponsiveImage(src.about?.editionImage ?? base.about.editionImage),
      closingHeading: asString(src.about?.closingHeading, base.about.closingHeading).slice(0, 240),
      closingHeadingItalic: asString(src.about?.closingHeadingItalic, base.about.closingHeadingItalic).slice(0, 240),
      closingCta: sanitizeCta(src.about?.closingCta) ?? base.about.closingCta,
    },
    footer: {
      newsletterHeading: asString(src.footer?.newsletterHeading, base.footer.newsletterHeading).slice(0, 240),
      columns: rawColumns.slice(0, 4).map((col) => ({
        heading: asString(col.heading).slice(0, 80),
        links: (Array.isArray(col.links) ? col.links : [])
          .filter((l) => l && typeof l === 'object')
          .slice(0, 10)
          .map((l) => ({
            label: asString(l.label).slice(0, 80),
            to: asString(l.to, '/').slice(0, 300) || '/',
          })),
      })),
      brandWordmark: asString(src.footer?.brandWordmark, base.footer.brandWordmark).slice(0, 80),
      copyrightText: asString(src.footer?.copyrightText, base.footer.copyrightText).slice(0, 200),
      locationsText: asString(src.footer?.locationsText, base.footer.locationsText).slice(0, 200),
    },
  };

  return stripNullAndUndefined(merged);
}

export function mergeSiteContentWithDefaults(
  docData: Partial<SiteContent> | null | undefined,
  id: 'draft' | 'published',
): SiteContent {
  const base = clone(DEFAULT_SITE_CONTENT);
  const src = docData ?? {};
  return normalizeSiteContent(
    {
      ...base,
      ...src,
      announcement: { ...base.announcement, ...(src.announcement ?? {}) },
      heroes: Array.isArray(src.heroes) ? src.heroes : base.heroes,
      homeSections: Array.isArray(src.homeSections) ? src.homeSections : base.homeSections,
      about: { ...base.about, ...(src.about ?? {}) },
      footer: { ...base.footer, ...(src.footer ?? {}) },
    },
    id,
  );
}
