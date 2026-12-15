import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { env } from '../config/env';
import { requireAdmin, requireAuth } from '../middleware/auth';
import { strictLimiter } from '../middleware/security';
import {
  fetchAllMediaReferences,
  getFirestoreDocWithToken,
  listFirestoreCollectionWithToken,
  patchFirestoreDocWithToken,
} from '../services/firestoreRest';
import {
  ImageValidationError,
  MAX_IMAGE_UPLOAD_BYTES,
  validateAndSanitizeImage,
} from '../services/imageProcessor';
import {
  describeR2Error,
  extractObjectKeyFromUrl,
  isValidObjectKey,
  R2ConfigurationError,
  r2Storage,
  sanitizeFolder,
} from '../services/r2Storage';
import type { MediaAsset } from '../../src/types/models';

export const MEDIA_INDEX_KEY = 'cms-data/media-index.json';
export const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');
const SAFE_LEGACY_FILENAME = /^[a-zA-Z0-9._-]{1,180}$/;

function inferMimeFromKey(key: string): string {
  const lower = key.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  return 'image/jpeg';
}

function sanitizeAssetVariant(raw: unknown): MediaAsset['variant'] {
  return raw === 'desktop' || raw === 'mobile' ? raw : 'general';
}

function sanitizeAssetName(raw: unknown, fallbackKey: string): string {
  const str = typeof raw === 'string' ? raw.trim() : '';
  if (str) return str.slice(0, 200);
  const tail = fallbackKey.split('/').pop() || 'image';
  return tail.slice(0, 200);
}

async function readMediaIndex(): Promise<MediaAsset[]> {
  if (!r2Storage.isConfigured()) return [];
  const stored = await r2Storage.getJsonObject<MediaAsset[]>(MEDIA_INDEX_KEY).catch(() => null);
  return Array.isArray(stored) ? stored.filter((a) => a && typeof a.url === 'string' && typeof a.id === 'string') : [];
}

async function writeMediaIndex(items: MediaAsset[]): Promise<void> {
  if (!r2Storage.isConfigured()) return;
  const sorted = [...items]
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
    .slice(0, 500);
  await r2Storage.putJsonObject(MEDIA_INDEX_KEY, sorted);
}

function resolveLegacyPath(filename: string): string | null {
  if (!SAFE_LEGACY_FILENAME.test(filename) || filename.includes('..') || filename.startsWith('.')) {
    return null;
  }
  const resolved = path.resolve(UPLOADS_DIR, filename);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

function rejectOversizedBeforeBuffer(req: Request, res: Response, next: NextFunction) {
  const rawLen = req.headers['content-length'];
  if (rawLen) {
    const parsed = Number(rawLen);
    if (Number.isFinite(parsed) && parsed > MAX_IMAGE_UPLOAD_BYTES) {
      res.status(413).json({
        code: 'payload_too_large',
        message: 'Image must be 5 MB or smaller.',
        maxBytes: MAX_IMAGE_UPLOAD_BYTES,
      });
      return;
    }
  }
  next();
}

function handleUploadParserError(err: unknown, _req: Request, res: Response, next: NextFunction) {
  if (!err) {
    next();
    return;
  }
  const parserErr = err as { type?: string; status?: number; message?: string };
  if (parserErr.type === 'entity.too.large' || parserErr.status === 413) {
    res.status(413).json({
      code: 'payload_too_large',
      message: 'Image must be 5 MB or smaller.',
      maxBytes: MAX_IMAGE_UPLOAD_BYTES,
    });
    return;
  }
  res.status(parserErr.status || 400).json({
    code: 'invalid_upload',
    message: 'Unable to read uploaded image payload.',
  });
}

function resolveCandidateStorageKey(input: {
  paramKey?: string;
  queryKey?: unknown;
  bodyKey?: unknown;
  bodyStoragePath?: unknown;
  bodyUrl?: unknown;
}): string | null {
  const candidates = [
    input.paramKey,
    typeof input.queryKey === 'string' ? input.queryKey : undefined,
    typeof input.bodyKey === 'string' ? input.bodyKey : undefined,
    typeof input.bodyStoragePath === 'string' ? input.bodyStoragePath : undefined,
  ];
  for (const c of candidates) {
    if (!c) continue;
    const trimmed = c.trim().replace(/^\/+/, '');
    if (isValidObjectKey(trimmed)) return trimmed;
  }
  if (typeof input.bodyUrl === 'string' && env.r2.publicBaseUrl) {
    const extracted = extractObjectKeyFromUrl(input.bodyUrl, env.r2.publicBaseUrl);
    if (extracted) return extracted;
  }
  return null;
}

async function findReferencesForMedia(
  idToken: string,
  candidates: { key?: string | null; url?: string | null },
) {
  const { refsByUrl } = await fetchAllMediaReferences(idToken);
  const hits: { source: string; id: string; label: string }[] = [];

  const targetUrls = new Set<string>();
  if (candidates.url) targetUrls.add(candidates.url.trim());
  if (candidates.key && r2Storage.isConfigured()) {
    targetUrls.add(r2Storage.getPublicUrl(candidates.key));
  }

  for (const [refUrl, refHits] of refsByUrl.entries()) {
    const matchesExact = targetUrls.has(refUrl);
    const matchesKeySuffix = Boolean(candidates.key && refUrl.endsWith(`/${candidates.key}`));
    if (matchesExact || matchesKeySuffix) {
      hits.push(...refHits);
    }
  }
  return hits;
}

export const mediaRouter = Router();

mediaRouter.get('/admin/media', requireAuth, requireAdmin, async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!r2Storage.isConfigured()) {
    res.json([]);
    return;
  }

  try {
    const [indexed, objects] = await Promise.all([
      readMediaIndex(),
      r2Storage.listObjects('', 500),
    ]);

    const objectsByKey = new Map(objects.map((o) => [o.key, o]));
    const byKey = new Map<string, MediaAsset>();
    const results: MediaAsset[] = [];

    for (const item of indexed) {
      const k = item.storageKey || item.storagePath;
      if (k) {
        if (!objectsByKey.has(k)) continue;
        if (!byKey.has(k)) {
          byKey.set(k, item);
          results.push(item);
        }
      } else {
        results.push(item);
      }
    }

    for (const obj of objects) {
      if (byKey.has(obj.key)) continue;
      results.push({
        id: `media-r2-${crypto.createHash('sha1').update(obj.key).digest('hex').slice(0, 12)}`,
        url: obj.url,
        name: sanitizeAssetName('', obj.key),
        contentType: inferMimeFromKey(obj.key),
        sizeBytes: Math.max(1, obj.sizeBytes),
        variant: 'general',
        storageProvider: 'cloudflare_r2',
        storagePath: obj.key,
        storageKey: obj.key,
        createdAt: obj.lastModified ? obj.lastModified.toISOString() : new Date().toISOString(),
      });
    }

    results.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    res.json(results);
  } catch (err) {
    const info = describeR2Error(err, 'Unable to list media library from Cloudflare R2.');
    res.status(info.status).json({ code: info.code, message: info.message });
  }
});

mediaRouter.post(
  '/admin/media',
  strictLimiter,
  requireAuth,
  requireAdmin,
  rejectOversizedBeforeBuffer,
  express.raw({
    type: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
    limit: MAX_IMAGE_UPLOAD_BYTES,
  }),
  handleUploadParserError,
  async (req, res) => {
    if (!r2Storage.isConfigured()) {
      res.status(503).json({
        code: 'storage_not_configured',
        message: 'Cloudflare R2 storage is not configured on the server.',
        missing: r2Storage.getMissingConfigFields(),
      });
      return;
    }

    try {
      const processed = await validateAndSanitizeImage(
        req.body as Buffer,
        typeof req.headers['content-type'] === 'string' ? req.headers['content-type'] : undefined,
      );

      const folder = sanitizeFolder(typeof req.query.folder === 'string' ? req.query.folder : 'media');
      const stored = await r2Storage.uploadImage({
        buffer: processed.buffer,
        contentType: processed.mime,
        ext: processed.ext,
        folder,
      });

      const replaceKeyRaw =
        typeof req.query.replaceKey === 'string'
          ? req.query.replaceKey
          : typeof req.headers['x-replace-key'] === 'string'
            ? req.headers['x-replace-key']
            : '';

      let replacedOldKey = false;
      let removedOldKey: string | null = null;
      if (replaceKeyRaw) {
        const oldKey = replaceKeyRaw.trim().replace(/^\/+/, '');
        if (isValidObjectKey(oldKey) && oldKey !== stored.key && req.authToken) {
          try {
            const refs = await findReferencesForMedia(req.authToken, { key: oldKey });
            if (refs.length === 0) {
              await r2Storage.deleteObject(oldKey);
              replacedOldKey = true;
              removedOldKey = oldKey;
            }
          } catch {
            /* Keep old object if reference verification fails rather than deleting in-use media */
          }
        }
      }

      const rawName =
        typeof req.query.name === 'string'
          ? req.query.name
          : typeof req.headers['x-file-name'] === 'string'
            ? req.headers['x-file-name']
            : '';
      let decodedName = rawName;
      try {
        decodedName = rawName ? decodeURIComponent(rawName) : '';
      } catch {
        decodedName = rawName;
      }

      const asset: MediaAsset = {
        id: `media-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`,
        url: stored.url,
        name: sanitizeAssetName(decodedName, stored.key),
        contentType: stored.contentType,
        sizeBytes: stored.sizeBytes,
        width: processed.width,
        height: processed.height,
        variant: sanitizeAssetVariant(req.query.variant),
        storageProvider: 'cloudflare_r2',
        storagePath: stored.key,
        storageKey: stored.key,
        createdAt: new Date().toISOString(),
      };

      try {
        const currentIndex = await readMediaIndex();
        const filtered = removedOldKey
          ? currentIndex.filter((x) => x.storageKey !== removedOldKey && x.storagePath !== removedOldKey)
          : currentIndex;
        await writeMediaIndex([asset, ...filtered]);
      } catch {
        /* Index write is best-effort; GET /admin/media also reconciles directly from R2 objects */
      }

      res.status(201).json({
        id: asset.id,
        url: stored.url,
        name: asset.name,
        storageKey: stored.key,
        storagePath: stored.key,
        filename: stored.key,
        contentType: stored.contentType,
        sizeBytes: stored.sizeBytes,
        width: processed.width,
        height: processed.height,
        variant: asset.variant,
        storageProvider: 'cloudflare_r2',
        createdAt: asset.createdAt,
        replacedOldKey,
      });
    } catch (err) {
      if (err instanceof ImageValidationError) {
        res.status(err.status).json({ code: err.code, message: err.message });
        return;
      }
      if (err instanceof R2ConfigurationError) {
        res.status(err.status).json({ code: err.code, message: err.message });
        return;
      }
      const info = describeR2Error(err, 'Unable to upload image to object storage.');
      res.status(info.status).json({ code: info.code, message: info.message });
    }
  },
);

async function handleDeleteMedia(req: Request, res: Response) {
  const key = resolveCandidateStorageKey({
    paramKey: typeof req.params.key === 'string' ? req.params.key : typeof req.params.filename === 'string' ? req.params.filename : undefined,
    queryKey: req.query.key,
    bodyKey: (req.body as { key?: unknown } | undefined)?.key,
    bodyStoragePath: (req.body as { storagePath?: unknown } | undefined)?.storagePath,
    bodyUrl: (req.body as { url?: unknown } | undefined)?.url,
  });

  const bodyUrl = typeof (req.body as { url?: unknown } | undefined)?.url === 'string'
    ? String((req.body as { url: string }).url).trim()
    : '';
  const isRollback = req.query.rollback === '1';

  if (!key) {
    res.status(400).json({ code: 'invalid_storage_key', message: 'Invalid storage key.' });
    return;
  }

  if (!isRollback && req.authToken) {
    try {
      const references = await findReferencesForMedia(req.authToken, {
        key,
        url: bodyUrl || (key.includes('/') ? null : `/media/${key}`),
      });
      if (references.length > 0) {
        res.status(409).json({
          code: 'media_in_use',
          message: 'Cannot delete image because it is still referenced by products, collections, or website content.',
          references,
        });
        return;
      }
    } catch {
      res.status(503).json({
        code: 'reference_check_failed',
        message: 'Unable to verify whether this image is in use. Deletion aborted safely.',
      });
      return;
    }
  }

  // Legacy single-filename asset on local disk (if present and unreferenced)
  if (!key.includes('/')) {
    const legacyPath = resolveLegacyPath(key);
    if (!legacyPath) {
      res.status(400).json({ code: 'invalid_storage_key', message: 'Invalid media filename.' });
      return;
    }
    try {
      await fs.unlink(legacyPath);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code !== 'ENOENT') {
        res.status(500).json({ code: 'delete_failed', message: 'Unable to delete legacy media file.' });
        return;
      }
    }
    res.status(204).end();
    return;
  }

  if (!r2Storage.isConfigured()) {
    res.status(503).json({
      code: 'storage_not_configured',
      message: 'Cloudflare R2 storage is not configured on the server.',
    });
    return;
  }

  try {
    await r2Storage.deleteObject(key);
    try {
      const currentIndex = await readMediaIndex();
      const nextIndex = currentIndex.filter((x) => x.storageKey !== key && x.storagePath !== key && (!bodyUrl || x.url !== bodyUrl));
      if (nextIndex.length !== currentIndex.length) {
        await writeMediaIndex(nextIndex);
      }
    } catch {
      /* ignore index sync error */
    }
    res.status(204).end();
  } catch (err) {
    const info = describeR2Error(err, 'Unable to delete object from R2 storage.');
    res.status(info.status).json({ code: info.code, message: info.message });
  }
}

mediaRouter.delete('/admin/media', strictLimiter, requireAuth, requireAdmin, handleDeleteMedia);
mediaRouter.delete('/admin/media/:filename', strictLimiter, requireAuth, requireAdmin, handleDeleteMedia);
mediaRouter.delete('/admin/media/*key', strictLimiter, requireAuth, requireAdmin, (req, res, next) => {
  const wildcard = (req.params as { key?: string | string[] }).key;
  if (Array.isArray(wildcard)) {
    (req.params as { key?: string }).key = wildcard.join('/');
  }
  return handleDeleteMedia(req, res).catch(next);
});

const cleanupSchema = z.object({
  dryRun: z.boolean().default(true),
  minAgeMinutes: z.number().min(0).max(525600).default(60),
});

mediaRouter.post('/admin/media/cleanup', strictLimiter, requireAuth, requireAdmin, async (req, res) => {
  if (!r2Storage.isConfigured()) {
    res.status(503).json({
      code: 'storage_not_configured',
      message: 'Cloudflare R2 storage is not configured on the server.',
    });
    return;
  }

  const parsed = cleanupSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(422).json({ code: 'validation_error', message: 'Invalid cleanup options.' });
    return;
  }

  try {
    const [objects, refData] = await Promise.all([
      r2Storage.listObjects('', 500),
      fetchAllMediaReferences(req.authToken!),
    ]);

    const cutoffMs = Date.now() - parsed.data.minAgeMinutes * 60_000;
    const orphaned: string[] = [];
    const deleted: string[] = [];
    const skippedTooNew: string[] = [];

    for (const obj of objects) {
      if (obj.key.startsWith('legacy-media/')) continue;
      if (refData.refsByUrl.has(obj.url)) continue;

      const modifiedMs = obj.lastModified ? obj.lastModified.getTime() : 0;
      if (parsed.data.minAgeMinutes > 0 && modifiedMs > cutoffMs) {
        skippedTooNew.push(obj.key);
        continue;
      }

      orphaned.push(obj.key);
      if (!parsed.data.dryRun) {
        await r2Storage.deleteObject(obj.key);
        deleted.push(obj.key);
      }
    }

    if (!parsed.data.dryRun && deleted.length > 0) {
      try {
        const deletedSet = new Set(deleted);
        const currentIndex = await readMediaIndex();
        const nextIndex = currentIndex.filter((x) => !deletedSet.has(x.storageKey || x.storagePath || ''));
        if (nextIndex.length !== currentIndex.length) {
          await writeMediaIndex(nextIndex);
        }
      } catch {
        /* ignore index sync error */
      }
    }

    res.json({
      dryRun: parsed.data.dryRun,
      scanned: objects.length,
      referencedCount: refData.refsByUrl.size,
      orphaned,
      deleted,
      skippedTooNew,
    });
  } catch (err) {
    const info = describeR2Error(err, 'Unable to complete abandoned upload scan.');
    res.status(info.status).json({ code: info.code, message: info.message });
  }
});

const migrateSchema = z.object({
  dryRun: z.boolean().default(true),
  updateFirestore: z.boolean().default(false),
  force: z.boolean().default(false),
});

mediaRouter.post('/admin/media/migrate-legacy', strictLimiter, requireAuth, requireAdmin, async (req, res) => {
  if (!r2Storage.isConfigured()) {
    res.status(503).json({
      code: 'storage_not_configured',
      message: 'Cloudflare R2 storage is not configured on the server.',
    });
    return;
  }

  const parsed = migrateSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(422).json({ code: 'validation_error', message: 'Invalid migration parameters.' });
    return;
  }

  let files: string[] = [];
  try {
    const entries = await fs.readdir(UPLOADS_DIR, { withFileTypes: true });
    files = entries.filter((e) => e.isFile() && SAFE_LEGACY_FILENAME.test(e.name)).map((e) => e.name);
  } catch {
    files = [];
  }

  const mappings: Record<string, string> = {};
  const results: { filename: string; oldUrl: string; newUrl: string; status: 'uploaded' | 'already_in_r2' | 'would_upload' | 'skipped_invalid' }[] = [];

  for (const filename of files) {
    const filePath = resolveLegacyPath(filename);
    if (!filePath) continue;
    const oldUrl = `/media/${filename}`;
    const targetKey = `legacy-media/${filename}`;
    const targetUrl = r2Storage.getPublicUrl(targetKey);

    try {
      const alreadyExists = await r2Storage.exists(targetKey);
      if (alreadyExists && !parsed.data.force) {
        mappings[oldUrl] = targetUrl;
        results.push({ filename, oldUrl, newUrl: targetUrl, status: 'already_in_r2' });
        continue;
      }

      if (parsed.data.dryRun) {
        mappings[oldUrl] = targetUrl;
        results.push({ filename, oldUrl, newUrl: targetUrl, status: 'would_upload' });
        continue;
      }

      const raw = await fs.readFile(filePath);
      const sanitized = await validateAndSanitizeImage(raw);
      const stored = await r2Storage.uploadImage({
        buffer: sanitized.buffer,
        contentType: sanitized.mime,
        ext: sanitized.ext,
        explicitKey: targetKey,
      });
      mappings[oldUrl] = stored.url;
      results.push({ filename, oldUrl, newUrl: stored.url, status: 'uploaded' });
    } catch {
      results.push({ filename, oldUrl, newUrl: targetUrl, status: 'skipped_invalid' });
    }
  }

  let updatedDocs = 0;
  if (!parsed.data.dryRun && parsed.data.updateFirestore && Object.keys(mappings).length > 0 && req.authToken) {
    const rewriteUrl = (u?: string) => (u && mappings[u] ? mappings[u] : u);
    const token = req.authToken;

    const products = await listFirestoreCollectionWithToken<{ images?: { url: string; alt: string }[] }>('products', token);
    for (const p of products) {
      const imgs = p.data.images ?? [];
      let changed = false;
      const nextImgs = imgs.map((img) => {
        const nextUrl = rewriteUrl(img.url);
        if (nextUrl && nextUrl !== img.url) {
          changed = true;
          return { ...img, url: nextUrl };
        }
        return img;
      });
      if (changed) {
        await patchFirestoreDocWithToken(`products/${p.id}`, { images: nextImgs }, token);
        updatedDocs++;
      }
    }

    const collections = await listFirestoreCollectionWithToken<{
      heroImage?: { url: string; alt: string };
      mobileHeroImage?: { url: string; alt: string };
    }>('collections', token);
    for (const c of collections) {
      const patch: Record<string, unknown> = {};
      if (c.data.heroImage?.url && mappings[c.data.heroImage.url]) {
        patch.heroImage = { ...c.data.heroImage, url: mappings[c.data.heroImage.url] };
      }
      if (c.data.mobileHeroImage?.url && mappings[c.data.mobileHeroImage.url]) {
        patch.mobileHeroImage = { ...c.data.mobileHeroImage, url: mappings[c.data.mobileHeroImage.url] };
      }
      if (Object.keys(patch).length > 0) {
        await patchFirestoreDocWithToken(`collections/${c.id}`, patch, token);
        updatedDocs++;
      }
    }

    for (const cmsPath of ['cms/draft', 'cms/published']) {
      const cmsDoc = await getFirestoreDocWithToken<Record<string, unknown>>(cmsPath, token);
      if (!cmsDoc) continue;
      let changed = false;
      const rewriteResp = (img: unknown) => {
        if (!img || typeof img !== 'object') return img;
        const o = img as { desktopUrl?: string; mobileUrl?: string; alt?: string };
        const nd = rewriteUrl(o.desktopUrl);
        const nm = rewriteUrl(o.mobileUrl);
        if (nd !== o.desktopUrl || nm !== o.mobileUrl) {
          changed = true;
          return { ...o, ...(nd !== undefined ? { desktopUrl: nd } : {}), ...(nm !== undefined ? { mobileUrl: nm } : {}) };
        }
        return o;
      };
      const heroes = Array.isArray(cmsDoc.heroes)
        ? cmsDoc.heroes.map((h) => (h && typeof h === 'object' ? { ...(h as object), image: rewriteResp((h as { image?: unknown }).image) } : h))
        : cmsDoc.heroes;
      const homeSections = Array.isArray(cmsDoc.homeSections)
        ? cmsDoc.homeSections.map((s) =>
            s && typeof s === 'object' && (s as { image?: unknown }).image
              ? { ...(s as object), image: rewriteResp((s as { image?: unknown }).image) }
              : s,
          )
        : cmsDoc.homeSections;
      let about = cmsDoc.about;
      if (about && typeof about === 'object') {
        const a = about as { heroImage?: unknown; craftImage?: unknown; editionImage?: unknown };
        about = {
          ...a,
          heroImage: rewriteResp(a.heroImage),
          craftImage: rewriteResp(a.craftImage),
          editionImage: rewriteResp(a.editionImage),
        };
      }
      if (changed) {
        await patchFirestoreDocWithToken(cmsPath, { heroes, homeSections, about }, token);
        updatedDocs++;
      }
    }
  }

  res.json({
    dryRun: parsed.data.dryRun,
    totalLocalFiles: files.length,
    updatedDocs,
    results,
  });
});

export function createLegacyMediaRouter(): Router {
  const router = Router();

  router.get(['/', '/*splat'], async (req, res) => {
    const rawRel = req.path.replace(/^\/+/, '');
    if (!rawRel || rawRel.includes('/')) {
      res.status(404).json({ code: 'not_found', message: 'Media asset not found.' });
      return;
    }

    const safeFilePath = resolveLegacyPath(rawRel);
    if (!safeFilePath) {
      res.status(404).json({ code: 'not_found', message: 'Media asset not found.' });
      return;
    }

    try {
      const stat = await fs.stat(safeFilePath);
      if (stat.isFile()) {
        res.setHeader('Cache-Control', 'public, max-age=604800');
        res.sendFile(safeFilePath, { dotfiles: 'deny' });
        return;
      }
    } catch {
      /* Not on local disk; check migrated legacy key in R2 if configured */
    }

    if (r2Storage.isConfigured()) {
      const legacyKey = `legacy-media/${rawRel}`;
      try {
        if (await r2Storage.exists(legacyKey)) {
          res.redirect(302, r2Storage.getPublicUrl(legacyKey));
          return;
        }
      } catch {
        /* Fall through to 404 */
      }
    }

    res.status(404).json({ code: 'not_found', message: 'Media asset not found.' });
  });

  return router;
}
