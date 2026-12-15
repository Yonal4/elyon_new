import { collection, doc, getDocs, limit, query, setDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { seedCollections, seedDiscounts, seedProducts, seedSettings } from '@/mockdata/seed';
import type { Services } from '../interfaces';
import { firebaseAuthService } from './authService';
import { firebaseCatalogService } from './catalogService';
import { firebaseCmsService, firebaseMediaService } from './cmsService';
import {
  firebaseAnalyticsService,
  firebaseCartService,
  firebaseContactService,
  firebaseCustomerService,
  firebaseDiscountService,
  firebaseInventoryService,
  firebaseOrderService,
  firebasePaymentService,
  firebaseSettingsService,
} from './commerceService';
import { stripUndefined } from './helpers';

export const firebaseServices: Services = {
  auth: firebaseAuthService,
  products: firebaseCatalogService,
  cart: firebaseCartService,
  orders: firebaseOrderService,
  inventory: firebaseInventoryService,
  payments: firebasePaymentService,
  customers: firebaseCustomerService,
  discounts: firebaseDiscountService,
  analytics: firebaseAnalyticsService,
  settings: firebaseSettingsService,
  contact: firebaseContactService,
  cms: firebaseCmsService,
  media: firebaseMediaService,
};

/**
 * Explicit one-time admin bootstrap action to populate an empty Firestore catalog
 * with the initial collection, settings, discounts, and flagship products.
 */
export async function seedInitialStoreCatalog(): Promise<{ seeded: boolean }> {
  const existing = await getDocs(query(collection(db, 'products'), limit(1)));
  if (!existing.empty) {
    return { seeded: false };
  }

  await setDoc(doc(db, 'settings', 'store'), stripUndefined(seedSettings));

  for (const col of seedCollections) {
    await setDoc(doc(db, 'collections', col.id), stripUndefined(col));
  }

  for (const prod of seedProducts.slice(0, 10)) {
    await setDoc(doc(db, 'products', prod.id), stripUndefined(prod));
  }

  for (const disc of seedDiscounts) {
    await setDoc(doc(db, 'discounts', disc.code), stripUndefined({ ...disc, id: disc.code }));
  }

  return { seeded: true };
}
