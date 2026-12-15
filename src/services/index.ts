/**
 * Single entry point for data access. UI imports `services` from here and
 * nothing else. Uses Cloudflare D1 + Firebase Auth + Express backend by default (`d1`),
 * or legacy Firebase Firestore (`firebase`) / pure REST (`api`) / local mock (`mock`) via VITE_DATA_SOURCE.
 */
import { apiServices } from './api';
import { d1Services, seedInitialD1Catalog } from './d1';
import { firebaseServices, seedInitialStoreCatalog as seedInitialFirestoreCatalog } from './firebase';
import { mockServices } from './mock';
import type { Services } from './interfaces';

const source = import.meta.env.VITE_DATA_SOURCE ?? 'd1';

export const services: Services =
  source === 'api'
    ? apiServices
    : source === 'mock'
      ? mockServices
      : source === 'firebase'
        ? firebaseServices
        : d1Services;

export const isMockMode = source === 'mock';

export async function seedInitialStoreCatalog(): Promise<{ seeded: boolean }> {
  if (source === 'firebase') {
    return seedInitialFirestoreCatalog();
  }
  return seedInitialD1Catalog();
}

export { ApiError } from './api/http';
export type { Services } from './interfaces';
