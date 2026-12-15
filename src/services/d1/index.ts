import type { Services } from '../interfaces';
import { d1AuthService } from './authService';
import { d1CatalogService } from './catalogService';
import { d1CmsService, d1MediaService } from './cmsService';
import {
  d1AnalyticsService,
  d1CartService,
  d1ContactService,
  d1CustomerService,
  d1DiscountService,
  d1InventoryService,
  d1OrderService,
  d1PaymentService,
  d1SettingsService,
} from './commerceService';
import { apiRequest } from './helpers';

export const d1Services: Services = {
  auth: d1AuthService,
  products: d1CatalogService,
  cart: d1CartService,
  orders: d1OrderService,
  inventory: d1InventoryService,
  payments: d1PaymentService,
  customers: d1CustomerService,
  discounts: d1DiscountService,
  analytics: d1AnalyticsService,
  settings: d1SettingsService,
  contact: d1ContactService,
  cms: d1CmsService,
  media: d1MediaService,
};

export async function seedInitialD1Catalog(): Promise<{ seeded: boolean }> {
  return apiRequest<{ seeded: boolean }>('POST', '/admin/catalog/seed', {
    body: {},
    requireAuthToken: true,
  });
}
