import { Router } from 'express';
import { cmsRepo } from '../db/repositories/cmsRepo';
import { requireAdmin, requireAuth } from '../middleware/auth';
import { strictLimiter } from '../middleware/security';
import { r2Storage } from '../services/r2Storage';
import { mergeSiteContentWithDefaults, normalizeSiteContent } from '../../shared/cms';
import type { SiteContent } from '../../src/types/models';

export const CMS_DRAFT_KEY = 'cms-data/draft.json';
export const CMS_PUBLISHED_KEY = 'cms-data/published.json';

export const cmsRouter = Router();

cmsRouter.get('/cms/published', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const d1Doc = await cmsRepo.getDocument('published');
    if (d1Doc) {
      res.json(d1Doc);
      return;
    }

    if (r2Storage.isConfigured()) {
      const stored = await r2Storage.getJsonObject<Partial<SiteContent>>(CMS_PUBLISHED_KEY).catch(() => null);
      if (stored) {
        res.json(mergeSiteContentWithDefaults(stored, 'published'));
        return;
      }
    }

    res.json(mergeSiteContentWithDefaults(null, 'published'));
  } catch (err) {
    console.error('Unable to read published CMS, serving defaults:', err);
    res.json(mergeSiteContentWithDefaults(null, 'published'));
  }
});

cmsRouter.get('/admin/cms/draft', requireAuth, requireAdmin, async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const d1Draft = await cmsRepo.getDocument('draft');
    if (d1Draft) {
      res.json(d1Draft);
      return;
    }

    const d1Published = await cmsRepo.getDocument('published');
    if (d1Published) {
      res.json(mergeSiteContentWithDefaults(d1Published, 'draft'));
      return;
    }

    if (r2Storage.isConfigured()) {
      const r2Draft = await r2Storage.getJsonObject<Partial<SiteContent>>(CMS_DRAFT_KEY).catch(() => null);
      if (r2Draft) {
        res.json(mergeSiteContentWithDefaults(r2Draft, 'draft'));
        return;
      }
      const r2Published = await r2Storage.getJsonObject<Partial<SiteContent>>(CMS_PUBLISHED_KEY).catch(() => null);
      if (r2Published) {
        res.json(mergeSiteContentWithDefaults(r2Published, 'draft'));
        return;
      }
    }

    res.json(mergeSiteContentWithDefaults(null, 'draft'));
  } catch (err) {
    res.status(500).json({
      code: 'cms_load_failed',
      message: err instanceof Error ? err.message : 'Unable to load CMS draft.',
    });
  }
});

cmsRouter.put('/admin/cms/draft', strictLimiter, requireAuth, requireAdmin, async (req, res) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    res.status(400).json({ code: 'invalid_payload', message: 'Invalid CMS payload.' });
    return;
  }

  try {
    const existing = await cmsRepo.getDocument('draft').catch(() => null);
    const bodyVersion = Number((req.body as Partial<SiteContent>).version);
    const existingVersion = Number(existing?.version);
    const curVer = Math.max(
      Number.isFinite(bodyVersion) ? Math.floor(bodyVersion) : 0,
      Number.isFinite(existingVersion) ? Math.floor(existingVersion) : 0,
    );
    const now = new Date().toISOString();

    let next: SiteContent;
    try {
      next = normalizeSiteContent(req.body as Partial<SiteContent>, 'draft', {
        version: Math.max(1, curVer + 1),
        updatedAt: now,
      });
    } catch (validationErr) {
      res.status(422).json({
        code: 'validation_error',
        message: validationErr instanceof Error ? validationErr.message : 'Invalid CMS content.',
      });
      return;
    }

    await cmsRepo.saveDocument(next);
    if (r2Storage.isConfigured()) {
      await r2Storage.putJsonObject(CMS_DRAFT_KEY, next).catch(() => undefined);
    }

    res.json(next);
  } catch (err) {
    res.status(500).json({
      code: 'cms_save_failed',
      message: err instanceof Error ? err.message : 'Unable to save CMS draft.',
    });
  }
});

cmsRouter.post('/admin/cms/publish', strictLimiter, requireAuth, requireAdmin, async (req, res) => {
  try {
    const hasBody = Boolean(req.body && typeof req.body === 'object' && !Array.isArray(req.body) && Object.keys(req.body).length > 0);
    const [existingDraft, existingPublished] = await Promise.all([
      cmsRepo.getDocument('draft').catch(() => null),
      cmsRepo.getDocument('published').catch(() => null),
    ]);
    const source = hasBody ? (req.body as Partial<SiteContent>) : existingDraft ?? existingPublished ?? null;

    const curVer = Math.max(
      Number.isFinite(Number(source?.version)) ? Math.floor(Number(source?.version)) : 0,
      Number.isFinite(Number(existingDraft?.version)) ? Math.floor(Number(existingDraft?.version)) : 0,
      Number.isFinite(Number(existingPublished?.version)) ? Math.floor(Number(existingPublished?.version)) : 0,
    );
    const nextVersion = Math.max(1, curVer + 1);
    const now = new Date().toISOString();

    let draftDoc: SiteContent;
    let publishedDoc: SiteContent;
    try {
      draftDoc = normalizeSiteContent(source, 'draft', {
        version: nextVersion,
        updatedAt: now,
        publishedAt: now,
      });
      publishedDoc = normalizeSiteContent(source, 'published', {
        version: nextVersion,
        updatedAt: now,
        publishedAt: now,
      });
    } catch (validationErr) {
      res.status(422).json({
        code: 'validation_error',
        message: validationErr instanceof Error ? validationErr.message : 'Invalid CMS content.',
      });
      return;
    }

    await Promise.all([
      cmsRepo.saveDocument(draftDoc),
      cmsRepo.saveDocument(publishedDoc),
    ]);

    if (r2Storage.isConfigured()) {
      await Promise.all([
        r2Storage.putJsonObject(CMS_DRAFT_KEY, draftDoc).catch(() => undefined),
        r2Storage.putJsonObject(CMS_PUBLISHED_KEY, publishedDoc).catch(() => undefined),
      ]);
    }

    res.json(publishedDoc);
  } catch (err) {
    res.status(500).json({
      code: 'cms_publish_failed',
      message: err instanceof Error ? err.message : 'Unable to publish CMS content.',
    });
  }
});
