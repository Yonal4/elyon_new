import { Router } from 'express';
import { requireAdmin, requireAuth } from '../middleware/auth';
import { strictLimiter } from '../middleware/security';
import { describeR2Error, R2ConfigurationError, r2Storage } from '../services/r2Storage';
import { mergeSiteContentWithDefaults, normalizeSiteContent } from '../../shared/cms';
import type { SiteContent } from '../../src/types/models';

export const CMS_DRAFT_KEY = 'cms-data/draft.json';
export const CMS_PUBLISHED_KEY = 'cms-data/published.json';

export const cmsRouter = Router();

cmsRouter.get('/cms/published', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!r2Storage.isConfigured()) {
    res.json(mergeSiteContentWithDefaults(null, 'published'));
    return;
  }

  try {
    const stored = await r2Storage.getJsonObject<Partial<SiteContent>>(CMS_PUBLISHED_KEY);
    res.json(mergeSiteContentWithDefaults(stored, 'published'));
  } catch (err) {
    console.error('Unable to read published CMS from R2, serving defaults:', err);
    res.json(mergeSiteContentWithDefaults(null, 'published'));
  }
});

cmsRouter.get('/admin/cms/draft', requireAuth, requireAdmin, async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!r2Storage.isConfigured()) {
    res.json(mergeSiteContentWithDefaults(null, 'draft'));
    return;
  }

  try {
    const draft = await r2Storage.getJsonObject<Partial<SiteContent>>(CMS_DRAFT_KEY);
    if (draft) {
      res.json(mergeSiteContentWithDefaults(draft, 'draft'));
      return;
    }
    const published = await r2Storage.getJsonObject<Partial<SiteContent>>(CMS_PUBLISHED_KEY);
    res.json(mergeSiteContentWithDefaults(published, 'draft'));
  } catch (err) {
    const info = describeR2Error(err, 'Unable to load CMS draft from Cloudflare R2.');
    res.status(info.status).json({ code: info.code, message: info.message });
  }
});

cmsRouter.put('/admin/cms/draft', strictLimiter, requireAuth, requireAdmin, async (req, res) => {
  if (!r2Storage.isConfigured()) {
    res.status(503).json({
      code: 'storage_not_configured',
      message: `Cloudflare R2 storage is not configured. Missing: ${r2Storage.getMissingConfigFields().join(', ')}.`,
      missing: r2Storage.getMissingConfigFields(),
    });
    return;
  }

  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    res.status(400).json({ code: 'invalid_payload', message: 'Invalid CMS payload.' });
    return;
  }

  try {
    const existing = await r2Storage.getJsonObject<Partial<SiteContent>>(CMS_DRAFT_KEY).catch(() => null);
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

    await r2Storage.putJsonObject(CMS_DRAFT_KEY, next);
    res.json(next);
  } catch (err) {
    if (err instanceof R2ConfigurationError) {
      res.status(err.status).json({ code: err.code, message: err.message });
      return;
    }
    const info = describeR2Error(err, 'Unable to save CMS draft to Cloudflare R2.');
    res.status(info.status).json({ code: info.code, message: info.message });
  }
});

cmsRouter.post('/admin/cms/publish', strictLimiter, requireAuth, requireAdmin, async (req, res) => {
  if (!r2Storage.isConfigured()) {
    res.status(503).json({
      code: 'storage_not_configured',
      message: `Cloudflare R2 storage is not configured. Missing: ${r2Storage.getMissingConfigFields().join(', ')}.`,
      missing: r2Storage.getMissingConfigFields(),
    });
    return;
  }

  try {
    const hasBody = Boolean(req.body && typeof req.body === 'object' && !Array.isArray(req.body) && Object.keys(req.body).length > 0);
    const existingDraft = await r2Storage.getJsonObject<Partial<SiteContent>>(CMS_DRAFT_KEY).catch(() => null);
    const existingPublished = await r2Storage.getJsonObject<Partial<SiteContent>>(CMS_PUBLISHED_KEY).catch(() => null);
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
      r2Storage.putJsonObject(CMS_DRAFT_KEY, draftDoc),
      r2Storage.putJsonObject(CMS_PUBLISHED_KEY, publishedDoc),
    ]);
    res.json(publishedDoc);
  } catch (err) {
    if (err instanceof R2ConfigurationError) {
      res.status(err.status).json({ code: err.code, message: err.message });
      return;
    }
    const info = describeR2Error(err, 'Unable to publish CMS content to Cloudflare R2.');
    res.status(info.status).json({ code: info.code, message: info.message });
  }
});
