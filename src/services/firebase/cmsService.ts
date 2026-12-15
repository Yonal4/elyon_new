import {
  deleteMediaFile,
  uploadMediaWithDetails,
} from '@/lib/firebase';
import { DEFAULT_SITE_CONTENT } from '@/content/defaultCms';
import type { CmsService, MediaService } from '../interfaces';
import type { MediaAsset, SiteContent } from '@/types/models';
import {
  mergeSiteContentWithDefaults,
  normalizeSiteContent,
} from '../../../shared/cms';
import { apiRequest, makeId, stripUndefined } from './helpers';

export { normalizeSiteContent };

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

const ALLOWED_MEDIA_FOLDERS = [
  'cms/hero',
  'cms/sections',
  'cms/about',
  'cms',
  'collections',
  'products',
] as const;

function inferFolderFromKey(key?: string): string | undefined {
  if (!key) return undefined;
  const clean = key.trim().replace(/^\/+/, '').toLowerCase();
  return ALLOWED_MEDIA_FOLDERS.find((folder) => clean.startsWith(`${folder}/`));
}

async function readImageDimensions(file: File): Promise<{ width?: number; height?: number }> {
  if (typeof window === 'undefined' || typeof Image === 'undefined') return {};
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve({
        width: img.naturalWidth > 0 ? Math.min(20000, Math.floor(img.naturalWidth)) : undefined,
        height: img.naturalHeight > 0 ? Math.min(20000, Math.floor(img.naturalHeight)) : undefined,
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve({});
    };
    img.src = objectUrl;
  });
}

async function uploadAssetToR2(
  file: File,
  opts: { folder?: string; variant?: MediaAsset['variant']; replaceKey?: string } = {},
): Promise<MediaAsset> {
  const dims = await readImageDimensions(file);
  const uploaded = await uploadMediaWithDetails(file, opts.folder ?? 'cms', {
    replaceKey: opts.replaceKey,
    variant: opts.variant ?? 'general',
  });

  return stripUndefined({
    id: uploaded.id || makeId('media'),
    url: uploaded.url,
    name: uploaded.name || (file.name || 'image').slice(0, 200),
    contentType: uploaded.contentType || file.type || 'image/jpeg',
    sizeBytes: Math.max(1, Math.min(5242880, Math.floor(uploaded.sizeBytes ?? file.size))),
    width: uploaded.width ?? dims.width,
    height: uploaded.height ?? dims.height,
    variant: uploaded.variant ?? opts.variant ?? 'general',
    storageProvider: uploaded.storageProvider,
    storagePath: uploaded.storagePath,
    storageKey: uploaded.storageKey,
    createdAt: uploaded.createdAt || new Date().toISOString(),
  });
}

export const firebaseCmsService: CmsService = {
  async getPublished(): Promise<SiteContent> {
    try {
      const data = await apiRequest<Partial<SiteContent>>('GET', '/cms/published');
      return mergeSiteContentWithDefaults(data, 'published');
    } catch {
      return clone(DEFAULT_SITE_CONTENT);
    }
  },

  async getDraft(): Promise<SiteContent> {
    const data = await apiRequest<Partial<SiteContent>>('GET', '/admin/cms/draft', {
      requireAuthToken: true,
    });
    return mergeSiteContentWithDefaults(data, 'draft');
  },

  async saveDraft(content: SiteContent): Promise<SiteContent> {
    const next = normalizeSiteContent(content, 'draft');
    const saved = await apiRequest<SiteContent>('PUT', '/admin/cms/draft', {
      body: next,
      requireAuthToken: true,
    });
    return mergeSiteContentWithDefaults(saved, 'draft');
  },

  async publish(content?: SiteContent): Promise<SiteContent> {
    const payload = content ? normalizeSiteContent(content, 'published') : undefined;
    const published = await apiRequest<SiteContent>('POST', '/admin/cms/publish', {
      body: payload ?? {},
      requireAuthToken: true,
    });
    return mergeSiteContentWithDefaults(published, 'published');
  },
};

export const firebaseMediaService: MediaService = {
  async list(): Promise<MediaAsset[]> {
    return apiRequest<MediaAsset[]>('GET', '/admin/media', {
      requireAuthToken: true,
    });
  },

  async upload(
    file: File,
    opts: { folder?: string; variant?: MediaAsset['variant']; replaceKey?: string } = {},
  ): Promise<MediaAsset> {
    return uploadAssetToR2(file, opts);
  },

  async replace(
    oldAsset: MediaAsset,
    file: File,
    opts: { folder?: string; variant?: MediaAsset['variant'] } = {},
  ): Promise<MediaAsset> {
    const oldKey = oldAsset.storageKey || oldAsset.storagePath;
    const inferredFolder = inferFolderFromKey(oldKey) ?? 'cms';
    return uploadAssetToR2(file, {
      folder: opts.folder ?? inferredFolder,
      variant: opts.variant ?? oldAsset.variant,
      replaceKey: oldKey,
    });
  },

  async remove(asset: MediaAsset): Promise<void> {
    await deleteMediaFile({
      storageProvider: asset.storageProvider,
      storagePath: asset.storagePath,
      storageKey: asset.storageKey,
      url: asset.url,
    });
  },

  async cleanupAbandoned(opts: { dryRun?: boolean; minAgeMinutes?: number } = {}) {
    return apiRequest('POST', '/admin/media/cleanup', {
      body: {
        dryRun: opts.dryRun ?? false,
        minAgeMinutes: opts.minAgeMinutes ?? 60,
      },
      requireAuthToken: true,
    });
  },
};
