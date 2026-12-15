import { env } from '../config/env';
import { r2Storage } from './r2Storage';

interface FirestoreValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  mapValue?: { fields?: Record<string, FirestoreValue> };
  arrayValue?: { values?: FirestoreValue[] };
  nullValue?: null;
}

interface FirestoreDocument {
  name: string;
  fields?: Record<string, FirestoreValue>;
}

function decodeValue(v: FirestoreValue | undefined): unknown {
  if (!v) return undefined;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) {
    return (v.arrayValue?.values ?? []).map(decodeValue);
  }
  if ('mapValue' in v) {
    const out: Record<string, unknown> = {};
    for (const [k, child] of Object.entries(v.mapValue?.fields ?? {})) {
      out[k] = decodeValue(child);
    }
    return out;
  }
  return undefined;
}

function encodeValue(val: unknown): FirestoreValue {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(encodeValue) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = encodeValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function decodeDocument<T = Record<string, unknown>>(doc: FirestoreDocument): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc.fields ?? {})) {
    out[k] = decodeValue(v);
  }
  return out as T;
}

function getFirestoreDocBaseUrl(): string | null {
  const projectId = env.firebase.projectId;
  if (!projectId || !/^[a-zA-Z0-9-]+$/.test(projectId)) return null;
  const dbId = env.firebase.firestoreDatabaseId || '(default)';
  if (!/^[a-zA-Z0-9()-]+$/.test(dbId)) return null;
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(dbId)}/documents`;
}

export async function getFirestoreDocWithToken<T = Record<string, unknown>>(
  docPath: string,
  idToken: string,
): Promise<T | null> {
  const base = getFirestoreDocBaseUrl();
  if (!base || !idToken) return null;
  const cleanPath = docPath.replace(/^\/+/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${base}/${cleanPath}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`Firestore REST GET failed with status ${res.status}`);
    }
    const json = (await res.json()) as FirestoreDocument;
    return decodeDocument<T>(json);
  } finally {
    clearTimeout(timer);
  }
}

export async function listFirestoreCollectionWithToken<T = Record<string, unknown>>(
  collectionName: string,
  idToken: string,
  pageSize = 200,
): Promise<{ id: string; data: T }[]> {
  const base = getFirestoreDocBaseUrl();
  if (!base || !idToken) return [];
  if (!/^[a-zA-Z0-9_-]+$/.test(collectionName)) {
    throw new Error('Invalid Firestore collection name.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${base}/${encodeURIComponent(collectionName)}?pageSize=${Math.min(500, pageSize)}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (res.status === 404) return [];
    if (!res.ok) {
      throw new Error(`Firestore REST LIST failed with status ${res.status}`);
    }
    const json = (await res.json()) as { documents?: FirestoreDocument[] };
    return (json.documents ?? []).map((doc) => {
      const parts = doc.name.split('/');
      return {
        id: parts[parts.length - 1] || '',
        data: decodeDocument<T>(doc),
      };
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function patchFirestoreDocWithToken(
  docPath: string,
  fieldsPatch: Record<string, unknown>,
  idToken: string,
): Promise<void> {
  const base = getFirestoreDocBaseUrl();
  if (!base || !idToken) return;
  const cleanPath = docPath.replace(/^\/+/, '');
  const keys = Object.keys(fieldsPatch).filter((k) => fieldsPatch[k] !== undefined);
  if (keys.length === 0) return;

  const maskParams = keys.map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
  const encodedFields: Record<string, FirestoreValue> = {};
  for (const k of keys) {
    encodedFields[k] = encodeValue(fieldsPatch[k]);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(`${base}/${cleanPath}?${maskParams}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ fields: encodedFields }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Firestore REST PATCH failed with status ${res.status}`);
    }
  } finally {
    clearTimeout(timer);
  }
}

export interface MediaReferenceHit {
  source: 'product' | 'collection' | 'cms_draft' | 'cms_published';
  id: string;
  label: string;
}

export function collectReferencesFromDocs(input: {
  products: { id: string; data: { name?: string; images?: Array<{ url?: string }> } }[];
  collections: { id: string; data: { name?: string; heroImage?: { url?: string }; mobileHeroImage?: { url?: string } } }[];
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

export async function fetchAllMediaReferences(idToken: string): Promise<{
  refsByUrl: Map<string, MediaReferenceHit[]>;
  mediaAssets: { id: string; data: { url?: string; storagePath?: string; storageKey?: string; storageProvider?: string } }[];
}> {
  const r2Configured = r2Storage.isConfigured();
  const [products, collections, fsCmsDraft, fsCmsPublished, mediaAssets, r2CmsDraft, r2CmsPublished] = await Promise.all([
    listFirestoreCollectionWithToken<{ name?: string; images?: Array<{ url?: string }> }>('products', idToken).catch(() => []),
    listFirestoreCollectionWithToken<{ name?: string; heroImage?: { url?: string }; mobileHeroImage?: { url?: string } }>('collections', idToken).catch(() => []),
    getFirestoreDocWithToken<Record<string, unknown>>('cms/draft', idToken).catch(() => null),
    getFirestoreDocWithToken<Record<string, unknown>>('cms/published', idToken).catch(() => null),
    listFirestoreCollectionWithToken<{ url?: string; storagePath?: string; storageKey?: string; storageProvider?: string }>('mediaAssets', idToken).catch(() => []),
    r2Configured ? r2Storage.getJsonObject<Record<string, unknown>>('cms-data/draft.json').catch(() => null) : Promise.resolve(null),
    r2Configured ? r2Storage.getJsonObject<Record<string, unknown>>('cms-data/published.json').catch(() => null) : Promise.resolve(null),
  ]);

  const refsByUrl = collectReferencesFromDocs({
    products,
    collections,
    cmsDraft: r2CmsDraft ?? fsCmsDraft,
    cmsPublished: r2CmsPublished ?? fsCmsPublished,
  });

  if (r2CmsDraft && fsCmsDraft) {
    for (const [k, hits] of collectReferencesFromDocs({ products: [], collections: [], cmsDraft: fsCmsDraft, cmsPublished: fsCmsPublished }).entries()) {
      const existing = refsByUrl.get(k) ?? [];
      refsByUrl.set(k, [...existing, ...hits]);
    }
  }

  return { refsByUrl, mediaAssets };
}
