/**
 * Single entry point for data access. UI imports `services` from here and
 * nothing else. Uses Firebase + Express backend by default (`firebase`),
 * or pure REST API (`api`) / local mock (`mock`) via VITE_DATA_SOURCE.
 */
import { apiServices } from './api';
import { firebaseServices } from './firebase';
import { mockServices } from './mock';
import type { Services } from './interfaces';

const source = import.meta.env.VITE_DATA_SOURCE ?? 'firebase';

export const services: Services =
  source === 'api' ? apiServices : source === 'mock' ? mockServices : firebaseServices;
export const isMockMode = source === 'mock';
export { ApiError } from './api/http';
export type { Services } from './interfaces';
