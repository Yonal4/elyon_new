import type { MediaAsset, SiteContent } from '../../../src/types/models';
import { mergeSiteContentWithDefaults } from '../../../shared/cms';
import { getDb } from '../d1';
import { ensureSchema } from '../schema';
import { r2Storage } from '../../services/r2Storage';
import { catalogRepo } from './catalogRepo';

export interface MediaReferenceHit {
  source: 'product' | 'collection' | 'cms_draft' | 'cms_published';
  id: string;
  label: string;
}

export function collectReferencesFromDocs(input: {
  products: { id: string; data: { name?: string; images?: Array<{ url?: string }> } }[];
  collections: {
    id: string;
    data: { name?: string; heroImage?: { url?: string }; mobileHeroImage?: { url?: string } };
  }[];
  cmsDraft: Record<string, unknown> | null;
  cmsPublished: Record<string, unknown> | null;
}): Map<string, MediaReferenceHit[]> {
  const refs = new Map<string, MediaReferenceHit[]>();
  const addRef = (url: unknown, hit: MediaReferenceHit) => {
    if (typeof url !== 'string' || !url.trim()) return;
    const clean = url.trim();
    const list = refs.get(clean) ?? [];
    list.push(hit);
    refs.set(clean, list);
  };

  for (const p of input.products) {
    for (const img of p.data.images ?? []) {
      addRef(img?.url, { source: 'product', id: p.id, label: p.data.name || p.id });
    }
  }

  for (const c of input.collections) {
    addRef(c.data.heroImage?.url, { source: 'collection', id: c.id, label: c.data.name || c.id });
    addRef(c.data.mobileHeroImage?.url, { source: 'collection', id: c.id, label: c.data.name || c.id });
  }

  const scanCms = (docObj: Record<string, unknown> | null, source: 'cms_draft' | 'cms_published') => {
    if (!docObj) return;
    const scanRespImg = (img: unknown, label: string) => {
      if (!img || typeof img !== 'object') return;
      const obj = img as { desktopUrl?: unknown; mobileUrl?: unknown };
      addRef(obj.desktopUrl, { source, id: source, label });
      addRef(obj.mobileUrl, { source, id: source, label });
    };

    const heroes = Array.isArray(docObj.heroes) ? docObj.heroes : [];
    heroes.forEach((h, i) => {
      if (h && typeof h === 'object') {
        scanRespImg((h as { image?: unknown }).image, `Hero #${i + 1}`);
      }
    });

    const sections = Array.isArray(docObj.homeSections) ? docObj.homeSections : [];
    sections.forEach((s, i) => {
      if (s && typeof s === 'object') {
        const sec = s as { title?: unknown; image?: unknown };
        scanRespImg(sec.image, `Section: ${typeof sec.title === 'string' && sec.title ? sec.title : i + 1}`);
      }
    });

    if (docObj.about && typeof docObj.about === 'object') {
      const about = docObj.about as { heroImage?: unknown; craftImage?: unknown; editionImage?: unknown };
      scanRespImg(about.heroImage, 'About Hero');
      scanRespImg(about.craftImage, 'About Craft');
      scanRespImg(about.editionImage, 'About Edition');
    }
  };

  scanCms(input.cmsDraft, 'cms_draft');
  scanCms(input.cmsPublished, 'cms_published');

  return refs;
}

export const cmsRepo = {
  async getDocument(id: 'draft' | 'published'): Promise<SiteContent | null> {
    await ensureSchema();
    const db = getDb();
    const row = await db.first<{ content_json: string }>(
      'SELECT content_json FROM cms_documents WHERE id = ? LIMIT 1',
      [id],
    );
    if (!row) return null;
    try {
      const parsed = JSON.parse(row.content_json) as Partial<SiteContent>;
      return mergeSiteContentWithDefaults(parsed, id);
    } catch {
      return null;
    }
  },

  async saveDocument(doc: SiteContent): Promise<SiteContent> {
    await ensureSchema();
    const db = getDb();
    await db.execute(
      `INSERT INTO cms_documents (id, version, updated_at, published_at, content_json)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         version = excluded.version,
         updated_at = excluded.updated_at,
         published_at = excluded.published_at,
         content_json = excluded.content_json`,
      [doc.id, doc.version, doc.updatedAt, doc.publishedAt ?? null, JSON.stringify(doc)],
    );
    return doc;
  },

  async listMediaAssets(): Promise<MediaAsset[]> {
    await ensureSchema();
    const db = getDb();
    const rows = await db.query<{
      id: string;
      url: string;
      name: string;
      content_type: string;
      size_bytes: number;
      width: number | null;
      height: number | null;
      variant: 'desktop' | 'mobile' | 'general';
      storage_provider: 'cloudflare_r2' | 'firebase_storage' | 'server_media';
      storage_path: string | null;
      storage_key: string | null;
      created_at: string;
    }>('SELECT * FROM media_assets ORDER BY created_at DESC LIMIT 500');

    return rows.map((r) => ({
      id: r.id,
      url: r.url,
      name: r.name,
      contentType: r.content_type,
      sizeBytes: Number(r.size_bytes),
      ...(r.width ? { width: Number(r.width) } : {}),
      ...(r.height ? { height: Number(r.height) } : {}),
      variant: r.variant,
      storageProvider: r.storage_provider,
      ...(r.storage_path ? { storagePath: r.storage_path } : {}),
      ...(r.storage_key ? { storageKey: r.storage_key } : {}),
      createdAt: r.created_at,
    }));
  },

  async upsertMediaAsset(asset: MediaAsset): Promise<void> {
    await ensureSchema();
    const db = getDb();
    await db.execute(
      `INSERT INTO media_assets (
        id, url, name, content_type, size_bytes, width, height,
        variant, storage_provider, storage_path, storage_key, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        url = excluded.url,
        name = excluded.name,
        content_type = excluded.content_type,
        size_bytes = excluded.size_bytes,
        width = excluded.width,
        height = excluded.height,
        variant = excluded.variant,
        storage_provider = excluded.storage_provider,
        storage_path = excluded.storage_path,
        storage_key = excluded.storage_key`,
      [
        asset.id,
        asset.url,
        asset.name,
        asset.contentType,
        asset.sizeBytes,
        asset.width ?? null,
        asset.height ?? null,
        asset.variant,
        asset.storageProvider,
        asset.storagePath ?? null,
        asset.storageKey ?? null,
        asset.createdAt,
      ],
    );
  },

  async deleteMediaAsset(key: string, url?: string): Promise<void> {
    await ensureSchema();
    const db = getDb();
    if (url) {
      await db.execute(
        'DELETE FROM media_assets WHERE storage_key = ? OR storage_path = ? OR url = ?',
        [key, key, url],
      );
    } else {
      await db.execute('DELETE FROM media_assets WHERE storage_key = ? OR storage_path = ?', [key, key]);
    }
  },

  async fetchAllMediaReferences(): Promise<{
    refsByUrl: Map<string, MediaReferenceHit[]>;
    mediaAssets: MediaAsset[];
  }> {
    const r2Configured = r2Storage.isConfigured();
    const [products, collections, d1Draft, d1Published, mediaAssets, r2Draft, r2Published] =
      await Promise.all([
        catalogRepo.listAllProductsRaw().catch(() => []),
        catalogRepo.listCollections(true).catch(() => []),
        this.getDocument('draft').catch(() => null),
        this.getDocument('published').catch(() => null),
        this.listMediaAssets().catch(() => []),
        r2Configured
          ? r2Storage.getJsonObject<Record<string, unknown>>('cms-data/draft.json').catch(() => null)
          : Promise.resolve(null),
        r2Configured
          ? r2Storage.getJsonObject<Record<string, unknown>>('cms-data/published.json').catch(() => null)
          : Promise.resolve(null),
      ]);

    const refsByUrl = collectReferencesFromDocs({
      products: products.map((p) => ({ id: p.id, data: { name: p.name, images: p.images } })),
      collections: collections.map((c) => ({
        id: c.id,
        data: { name: c.name, heroImage: c.heroImage, mobileHeroImage: c.mobileHeroImage },
      })),
      cmsDraft: (d1Draft as unknown as Record<string, unknown> | null) ?? r2Draft,
      cmsPublished: (d1Published as unknown as Record<string, unknown> | null) ?? r2Published,
    });

    if (d1Draft && r2Draft) {
      for (const [k, hits] of collectReferencesFromDocs({
        products: [],
        collections: [],
        cmsDraft: r2Draft,
        cmsPublished: r2Published,
      }).entries()) {
        const existing = refsByUrl.get(k) ?? [];
        refsByUrl.set(k, [...existing, ...hits]);
      }
    }

    return { refsByUrl, mediaAssets };
  },
};
