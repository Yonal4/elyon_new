import crypto from 'node:crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type _Object,
} from '@aws-sdk/client-s3';
import { env } from '../config/env';

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  publicBaseUrl: string;
}

export interface StoredR2Object {
  key: string;
  url: string;
  contentType: string;
  sizeBytes: number;
}

export interface ListedR2Object {
  key: string;
  url: string;
  sizeBytes: number;
  lastModified?: Date;
}

export interface S3LikeClient {
  send(command: unknown): Promise<unknown>;
}

const ALLOWED_FOLDERS = new Set([
  'products',
  'collections',
  'cms',
  'cms/hero',
  'cms/sections',
  'cms/about',
  'media',
  'legacy-media',
]);

const SAFE_OBJECT_KEY_RE = /^[a-z0-9/_-]{3,400}\.(jpg|jpeg|png|webp|gif)$/i;
const ALLOWED_JSON_KEYS = new Set([
  'cms-data/published.json',
  'cms-data/draft.json',
  'cms-data/media-index.json',
]);

export function sanitizeFolder(rawFolder?: string): string {
  const cleaned = String(rawFolder || 'media')
    .trim()
    .toLowerCase()
    .replace(/^\/+|\/+$/g, '')
    .replace(/\/+/g, '/');
  if (ALLOWED_FOLDERS.has(cleaned)) return cleaned;
  return 'media';
}

export function isValidObjectKey(key: string): boolean {
  if (!key || key.includes('..') || key.startsWith('/') || key.includes('\\')) {
    return false;
  }
  return SAFE_OBJECT_KEY_RE.test(key);
}

export function isValidJsonObjectKey(key: string): boolean {
  return ALLOWED_JSON_KEYS.has(key);
}

export function generateObjectKey(folder: string, ext: string): string {
  const safeFolder = sanitizeFolder(folder);
  const now = new Date();
  const ym = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const cleanExt = ext.replace(/^\./, '').toLowerCase();
  return `${safeFolder}/${ym}/${crypto.randomUUID()}.${cleanExt}`;
}

export function extractObjectKeyFromUrl(url: string, publicBaseUrl: string): string | null {
  if (!url || !publicBaseUrl) return null;
  const base = publicBaseUrl.replace(/\/+$/, '');
  if (!url.startsWith(`${base}/`)) return null;
  const rawKey = url.slice(base.length + 1).split('?')[0].split('#')[0];
  try {
    const decoded = decodeURIComponent(rawKey);
    return isValidObjectKey(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

export class R2ConfigurationError extends Error {
  status = 503;
  code = 'storage_not_configured';

  constructor(message: string) {
    super(message);
  }
}

export class R2StorageService {
  private client: S3LikeClient | null = null;
  private customConfig: R2Config | null;

  constructor(customConfig?: R2Config, customClient?: S3LikeClient) {
    this.customConfig = customConfig ?? null;
    if (customClient) {
      this.client = customClient;
    }
  }

  getConfig(): R2Config {
    return this.customConfig ?? env.r2;
  }

  getMissingConfigFields(): string[] {
    const cfg = this.getConfig();
    const missing: string[] = [];
    if (!cfg.accountId || !/^[a-zA-Z0-9_-]{8,128}$/.test(cfg.accountId)) {
      missing.push('R2_ACCOUNT_ID');
    }
    if (!cfg.accessKeyId) missing.push('R2_ACCESS_KEY_ID');
    if (!cfg.secretAccessKey) missing.push('R2_SECRET_ACCESS_KEY');
    if (!cfg.bucketName) missing.push('R2_BUCKET_NAME');
    if (!cfg.publicBaseUrl) missing.push('R2_PUBLIC_BASE_URL');
    return missing;
  }

  isConfigured(): boolean {
    return this.getMissingConfigFields().length === 0;
  }

  private getClient(): { client: S3LikeClient; config: R2Config } {
    const config = this.getConfig();
    const missing = this.getMissingConfigFields();
    if (missing.length > 0) {
      throw new R2ConfigurationError(
        `Cloudflare R2 storage is not configured. Missing: ${missing.join(', ')}.`,
      );
    }
    if (!this.client) {
      this.client = new S3Client({
        region: 'auto',
        endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
        credentials: {
          accessKeyId: config.accessKeyId,
          secretAccessKey: config.secretAccessKey,
        },
      });
    }
    return { client: this.client, config };
  }

  getPublicUrl(key: string): string {
    const config = this.getConfig();
    const base = config.publicBaseUrl.replace(/\/+$/, '');
    const cleanKey = key.replace(/^\/+/, '');
    return `${base}/${cleanKey}`;
  }

  async uploadImage(input: {
    buffer: Buffer;
    contentType: string;
    ext: string;
    folder?: string;
    explicitKey?: string;
  }): Promise<StoredR2Object> {
    const { client, config } = this.getClient();
    const key = input.explicitKey
      ? input.explicitKey.replace(/^\/+/, '')
      : generateObjectKey(input.folder ?? 'media', input.ext);

    if (!isValidObjectKey(key)) {
      throw new Error('Invalid object storage key.');
    }

    await client.send(
      new PutObjectCommand({
        Bucket: config.bucketName,
        Key: key,
        Body: input.buffer,
        ContentType: input.contentType,
        ContentLength: input.buffer.length,
        CacheControl: 'public, max-age=31536000, immutable',
      }),
    );

    return {
      key,
      url: this.getPublicUrl(key),
      contentType: input.contentType,
      sizeBytes: input.buffer.length,
    };
  }

  async exists(key: string): Promise<boolean> {
    if (!isValidObjectKey(key)) return false;
    const { client, config } = this.getClient();
    try {
      await client.send(
        new HeadObjectCommand({
          Bucket: config.bucketName,
          Key: key,
        }),
      );
      return true;
    } catch (err) {
      const status = (err as { $metadata?: { httpStatusCode?: number }; name?: string })?.$metadata?.httpStatusCode;
      const name = (err as { name?: string })?.name;
      if (status === 404 || name === 'NotFound' || name === 'NoSuchKey') {
        return false;
      }
      throw err;
    }
  }

  async deleteObject(key: string): Promise<void> {
    if (!isValidObjectKey(key)) {
      throw new Error('Invalid object storage key.');
    }
    const { client, config } = this.getClient();
    await client.send(
      new DeleteObjectCommand({
        Bucket: config.bucketName,
        Key: key,
      }),
    );
  }

  async listObjects(prefix = '', maxKeys = 500): Promise<ListedR2Object[]> {
    const { client, config } = this.getClient();
    const results: ListedR2Object[] = [];
    let continuationToken: string | undefined;

    do {
      const resp = (await client.send(
        new ListObjectsV2Command({
          Bucket: config.bucketName,
          Prefix: prefix || undefined,
          MaxKeys: Math.min(1000, maxKeys - results.length),
          ContinuationToken: continuationToken,
        }),
      )) as {
        Contents?: _Object[];
        IsTruncated?: boolean;
        NextContinuationToken?: string;
      };

      for (const obj of resp.Contents ?? []) {
        if (!obj.Key || !isValidObjectKey(obj.Key)) continue;
        results.push({
          key: obj.Key,
          url: this.getPublicUrl(obj.Key),
          sizeBytes: Number(obj.Size ?? 0),
          lastModified: obj.LastModified,
        });
        if (results.length >= maxKeys) break;
      }

      continuationToken = resp.IsTruncated ? resp.NextContinuationToken : undefined;
    } while (continuationToken && results.length < maxKeys);

    return results;
  }

  async getJsonObject<T>(key: string): Promise<T | null> {
    if (!isValidJsonObjectKey(key)) {
      throw new Error('Invalid JSON storage key.');
    }
    const { client, config } = this.getClient();
    try {
      const resp = (await client.send(
        new GetObjectCommand({
          Bucket: config.bucketName,
          Key: key,
        }),
      )) as {
        Body?: {
          transformToString?: (encoding?: string) => Promise<string>;
        } | Buffer | Uint8Array | string;
      };
      if (!resp.Body) return null;
      let raw = '';
      if (typeof resp.Body === 'string') {
        raw = resp.Body;
      } else if (Buffer.isBuffer(resp.Body) || resp.Body instanceof Uint8Array) {
        raw = Buffer.from(resp.Body).toString('utf8');
      } else if (typeof resp.Body.transformToString === 'function') {
        raw = await resp.Body.transformToString('utf8');
      }
      if (!raw.trim()) return null;
      return JSON.parse(raw) as T;
    } catch (err) {
      const status = (err as { $metadata?: { httpStatusCode?: number }; name?: string })?.$metadata?.httpStatusCode;
      const name = (err as { name?: string })?.name;
      if (status === 404 || name === 'NotFound' || name === 'NoSuchKey') {
        return null;
      }
      throw err;
    }
  }

  async putJsonObject(key: string, data: unknown): Promise<void> {
    if (!isValidJsonObjectKey(key)) {
      throw new Error('Invalid JSON storage key.');
    }
    const { client, config } = this.getClient();
    const body = Buffer.from(JSON.stringify(data), 'utf8');
    await client.send(
      new PutObjectCommand({
        Bucket: config.bucketName,
        Key: key,
        Body: body,
        ContentType: 'application/json; charset=utf-8',
        ContentLength: body.length,
        CacheControl: 'no-store',
      }),
    );
  }
}

export function describeR2Error(err: unknown, fallbackMessage: string): { status: number; code: string; message: string } {
  if (err instanceof R2ConfigurationError) {
    return { status: err.status, code: err.code, message: err.message };
  }
  const s3Err = err as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };
  const status = s3Err?.$metadata?.httpStatusCode;
  const name = s3Err?.name || s3Err?.Code || '';
  if (
    status === 401 ||
    status === 403 ||
    name === 'AccessDenied' ||
    name === 'InvalidAccessKeyId' ||
    name === 'SignatureDoesNotMatch'
  ) {
    return {
      status: 502,
      code: 'r2_auth_failed',
      message:
        'Cloudflare R2 rejected the server credentials. Check R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, and R2_BUCKET_NAME.',
    };
  }
  if (status === 404 || name === 'NoSuchBucket') {
    return {
      status: 502,
      code: 'r2_bucket_not_found',
      message: 'Cloudflare R2 bucket not found. Verify R2_BUCKET_NAME and R2_ACCOUNT_ID.',
    };
  }
  return { status: 502, code: 'r2_error', message: fallbackMessage };
}

export const r2Storage = new R2StorageService();
