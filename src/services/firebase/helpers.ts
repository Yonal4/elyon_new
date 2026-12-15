import { auth, db, handleFirestoreError, OperationType } from '@/lib/firebase';
import { ApiError } from '@/services/api/http';
import { doc, getDoc } from 'firebase/firestore';
import {
  computeCartTotals,
  DEFAULT_SETTINGS,
  shippingTable,
  usd,
} from '../../../shared/pricing';
import type { Paginated, StoreSettings } from '@/types/models';

export { computeCartTotals, DEFAULT_SETTINGS, shippingTable, usd };

export const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? '/api/v1';

export function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function stripUndefined<T>(obj: T): T {
  if (Array.isArray(obj)) {
    return obj.map(stripUndefined) as unknown as T;
  }
  if (obj && typeof obj === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return obj;
}

export function paginate<T>(items: T[], page = 1, pageSize = 20): Paginated<T> {
  const safePage = Math.max(1, page);
  const safeSize = Math.max(1, Math.min(200, pageSize));
  return {
    items: items.slice((safePage - 1) * safeSize, safePage * safeSize),
    total: items.length,
    page: safePage,
    pageSize: safeSize,
  };
}

export async function getStoreSettings(): Promise<StoreSettings> {
  try {
    const snap = await getDoc(doc(db, 'settings', 'store'));
    if (snap.exists()) return snap.data() as StoreSettings;
    return DEFAULT_SETTINGS;
  } catch (err) {
    if (err instanceof Error && err.message.includes('Missing or insufficient permissions')) {
      handleFirestoreError(err, OperationType.GET, 'settings/store');
    }
    return DEFAULT_SETTINGS;
  }
}

export async function apiRequest<T>(
  method: string,
  path: string,
  opts: { body?: unknown; headers?: Record<string, string>; requireAuthToken?: boolean } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(opts.headers ?? {}),
  };
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const currentUser = auth.currentUser;
  if (currentUser) {
    const token = await currentUser.getIdToken();
    headers.Authorization = `Bearer ${token}`;
  } else if (opts.requireAuthToken) {
    throw new ApiError(401, { code: 'unauthenticated', message: 'Please sign in to continue.' });
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      credentials: 'include',
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError(0, {
      code: 'network_error',
      message: 'Unable to reach the server. Check your connection and try again.',
    });
  }

  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) throw new ApiError(res.status, data ?? {});
  return data as T;
}
