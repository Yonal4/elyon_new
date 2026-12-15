import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (import.meta.env.VITE_DATA_SOURCE === 'firebase') {
  void testConnection();
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function resolveUploadMime(file: File): string {
  const raw = (file.type || '').trim().toLowerCase();
  if (raw === 'image/jpg') return 'image/jpeg';
  if (ALLOWED_IMAGE_TYPES.has(raw)) return raw;
  const lowerName = (file.name || '').toLowerCase();
  if (!raw) {
    if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg';
    if (lowerName.endsWith('.png')) return 'image/png';
    if (lowerName.endsWith('.webp')) return 'image/webp';
    if (lowerName.endsWith('.gif')) return 'image/gif';
  }
  return raw;
}

export interface UploadedMediaDetails {
  id?: string;
  url: string;
  name?: string;
  variant?: 'desktop' | 'mobile' | 'general';
  storageProvider: 'cloudflare_r2' | 'firebase_storage' | 'server_media';
  storagePath?: string;
  storageKey?: string;
  contentType?: string;
  sizeBytes?: number;
  width?: number;
  height?: number;
  createdAt?: string;
  replacedOldKey?: boolean;
}

export async function uploadMediaWithDetails(
  file: File,
  folder = 'products',
  opts: { replaceKey?: string; variant?: 'desktop' | 'mobile' | 'general' } = {},
): Promise<UploadedMediaDetails> {
  const mimeType = resolveUploadMime(file);
  if (!ALLOWED_IMAGE_TYPES.has(mimeType)) {
    throw new Error('Please choose a JPEG, PNG, WebP, or GIF image.');
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error('Image must be 5 MB or smaller.');
  }

  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in as an administrator to upload images.');
  }

  const token = await user.getIdToken();
  const params = new URLSearchParams({ folder });
  if (opts.replaceKey) {
    params.set('replaceKey', opts.replaceKey);
  }
  if (opts.variant) {
    params.set('variant', opts.variant);
  }
  if (file.name) {
    params.set('name', file.name.slice(0, 200));
  }

  const res = await fetch(`/api/v1/admin/media?${params.toString()}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': mimeType,
    },
    body: file,
  });

  if (!res.ok) {
    let message = 'Unable to upload image.';
    try {
      const data = (await res.json()) as { message?: string };
      if (data.message) message = data.message;
    } catch {
      /* ignore non-json error */
    }
    throw new Error(message);
  }

  const payload = (await res.json()) as {
    id?: string;
    url: string;
    name?: string;
    variant?: 'desktop' | 'mobile' | 'general';
    storageKey?: string;
    storagePath?: string;
    filename?: string;
    contentType?: string;
    sizeBytes?: number;
    width?: number;
    height?: number;
    createdAt?: string;
    storageProvider?: 'cloudflare_r2' | 'server_media';
    replacedOldKey?: boolean;
  };

  if (payload.storageProvider !== 'cloudflare_r2' || !payload.url || !/^https?:\/\//i.test(payload.url)) {
    throw new Error('Media upload did not return a valid Cloudflare R2 public URL.');
  }

  const key = payload.storageKey || payload.storagePath || payload.filename;
  return {
    id: payload.id,
    url: payload.url,
    name: payload.name || (file.name || 'image').slice(0, 200),
    variant: payload.variant ?? opts.variant ?? 'general',
    storageProvider: 'cloudflare_r2',
    storagePath: key,
    storageKey: key,
    contentType: payload.contentType || mimeType,
    sizeBytes: payload.sizeBytes ?? file.size,
    width: payload.width,
    height: payload.height,
    createdAt: payload.createdAt,
    replacedOldKey: Boolean(payload.replacedOldKey),
  };
}

export async function uploadMediaFile(file: File, folder = 'products'): Promise<string> {
  const details = await uploadMediaWithDetails(file, folder);
  return details.url;
}

export async function deleteMediaFile(input: {
  storageProvider: 'cloudflare_r2' | 'firebase_storage' | 'server_media';
  storagePath?: string;
  storageKey?: string;
  url: string;
  rollback?: boolean;
}): Promise<void> {
  if (input.storageProvider === 'firebase_storage') {
    throw new Error('Legacy Firebase Storage assets are no longer managed by this client.');
  }

  const key =
    input.storageKey ||
    input.storagePath ||
    (input.url.startsWith('/media/') ? input.url.slice('/media/'.length).split('?')[0] : '');

  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in as an administrator to delete images.');
  }

  const token = await user.getIdToken();
  const params = new URLSearchParams();
  if (key) params.set('key', key);
  if (input.rollback) params.set('rollback', '1');

  const res = await fetch(`/api/v1/admin/media?${params.toString()}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ key, url: input.url }),
  });

  if (res.status === 404 || res.status === 204 || res.ok) return;
  let message = 'Unable to delete image file.';
  try {
    const data = (await res.json()) as { message?: string };
    if (data.message) message = data.message;
  } catch {
    /* ignore */
  }
  throw new Error(message);
}
