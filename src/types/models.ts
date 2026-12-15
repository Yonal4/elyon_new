/**
 * Domain models. These mirror the JSON contracts documented in
 * docs/API_REQUIREMENTS.md. Money is always an integer in minor units (cents).
 */

export type ID = string;
export type Currency = 'USD';

export interface Money {
  amount: number; // minor units (cents)
  currency: Currency;
}

export interface ProductImage {
  url: string;
  alt: string;
}

export interface ProductVariant {
  id: ID;
  sku: string;
  size: string;
  color: string;
  stock: number;
  /** Optional per-variant price override */
  price?: Money;
}

export type ProductStatus = 'draft' | 'active' | 'archived';

export interface Product {
  id: ID;
  slug: string;
  name: string;
  subtitle: string;
  description: string;
  details: string[];
  materials: string;
  care: string;
  price: Money;
  compareAtPrice?: Money;
  category: string;
  collectionIds: ID[];
  images: ProductImage[];
  variants: ProductVariant[];
  tags: string[];
  status: ProductStatus;
  limitedEdition: boolean;
  editionSize?: number;
  isNew: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Collection {
  id: ID;
  slug: string;
  name: string;
  season: string;
  description: string;
  heroImage: ProductImage;
  mobileHeroImage?: ProductImage;
  productCount: number;
  status: 'draft' | 'published';
  featured: boolean;
}

export interface Address {
  id?: ID;
  firstName: string;
  lastName: string;
  line1: string;
  line2?: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
  phone?: string;
}

export interface Customer {
  id: ID;
  email: string;
  firstName: string;
  lastName: string;
  phone?: string;
  addresses: Address[];
  marketingOptIn: boolean;
  ordersCount: number;
  totalSpent: Money;
  createdAt: string;
  role: 'customer' | 'admin';
}

export interface CartItem {
  id: ID;
  productId: ID;
  variantId: ID;
  slug: string;
  name: string;
  size: string;
  color: string;
  image: ProductImage;
  unitPrice: Money;
  quantity: number;
  maxQuantity: number;
}

export interface Cart {
  id: ID;
  items: CartItem[];
  discountCode?: string;
  subtotal: Money;
  discount: Money;
  shipping: Money;
  tax: Money;
  total: Money;
}

export type OrderStatus =
  | 'pending'
  | 'paid'
  | 'processing'
  | 'shipped'
  | 'delivered'
  | 'cancelled'
  | 'refunded';

export type PaymentStatus = 'unpaid' | 'authorized' | 'paid' | 'failed' | 'refunded';

export interface OrderLine {
  productId: ID;
  variantId: ID;
  name: string;
  size: string;
  color: string;
  image: ProductImage;
  quantity: number;
  unitPrice: Money;
}

export interface Order {
  id: ID;
  number: string;
  customerId: ID | null;
  email: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  lines: OrderLine[];
  shippingAddress: Address;
  billingAddress: Address;
  shippingMethod: string;
  subtotal: Money;
  discount: Money;
  shipping: Money;
  tax: Money;
  total: Money;
  trackingNumber?: string;
  placedAt: string;
}

export interface ShippingMethod {
  id: ID;
  name: string;
  description: string;
  estimatedDays: string;
  price: Money;
}

export interface Discount {
  id: ID;
  code: string;
  type: 'percentage' | 'fixed' | 'free_shipping';
  value: number; // percent (0-100) or minor units
  minSubtotal?: Money;
  usageLimit?: number;
  usageCount: number;
  startsAt: string;
  endsAt?: string;
  active: boolean;
}

export interface InventoryItem {
  variantId: ID;
  productId: ID;
  productName: string;
  sku: string;
  size: string;
  color: string;
  stock: number;
  lowStockThreshold: number;
}

export interface AnalyticsSummary {
  range: { from: string; to: string };
  revenue: Money;
  orders: number;
  averageOrderValue: Money;
  newCustomers: number;
  conversionRate: number;
  revenueSeries: { date: string; revenue: number; orders: number }[];
  topProducts: { productId: ID; name: string; units: number; revenue: Money }[];
  channels: { name: string; share: number }[];
}

export interface StoreSettings {
  storeName: string;
  supportEmail: string;
  currency: Currency;
  freeShippingThreshold: Money;
  taxRate: number;
  lowStockThreshold: number;
  maintenanceMode: boolean;
}

/* ---------- Auth ---------- */
export interface AuthSession {
  user: Customer;
  /** Opaque token. Real backend should prefer httpOnly cookies; see docs. */
  token: string;
  expiresAt: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface RegisterRequest {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  marketingOptIn: boolean;
}

/* ---------- Queries ---------- */
export type ProductSort = 'featured' | 'newest' | 'price-asc' | 'price-desc';

export interface ProductQuery {
  q?: string;
  category?: string;
  collection?: string;
  size?: string;
  color?: string;
  minPrice?: number;
  maxPrice?: number;
  limitedOnly?: boolean;
  sort?: ProductSort;
  page?: number;
  pageSize?: number;
  status?: ProductStatus; // admin only
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

/* ---------- Checkout / Payments ---------- */
export interface CheckoutRequest {
  cartId: ID;
  email: string;
  shippingAddress: Address;
  billingAddress: Address;
  shippingMethodId: ID;
}

/**
 * Payment sessions are created by the backend with a PSP (e.g. Stripe).
 * The frontend NEVER marks an order paid; it only redirects to / embeds the
 * PSP and then reads the order's paymentStatus from the backend.
 */
export interface PaymentSession {
  orderId: ID;
  provider: string;
  clientSecret?: string;
  redirectUrl?: string;
}

export interface ApiErrorBody {
  code: string;
  message: string;
  fields?: Record<string, string>;
}

/* ---------- Website CMS & Media Library ---------- */
export interface ResponsiveImage {
  desktopUrl: string;
  mobileUrl?: string;
  alt: string;
}

export interface CmsCta {
  label: string;
  link: string;
}

export interface CmsHeroSection {
  id: ID;
  enabled: boolean;
  eyebrow: string;
  titleLine1: string;
  titleLine2: string;
  subtitle: string;
  primaryCta: CmsCta;
  secondaryCta?: CmsCta;
  image: ResponsiveImage;
}

export type CmsHomeSectionType =
  | 'marquee'
  | 'products_grid'
  | 'editorial_split'
  | 'collections_showcase'
  | 'maison_banner'
  | 'promo_banner';

export interface CmsHomeSection {
  id: ID;
  type: CmsHomeSectionType;
  enabled: boolean;
  eyebrow: string;
  title: string;
  titleItalic?: string;
  description: string;
  cta?: CmsCta;
  theme: 'light' | 'dark';
  image?: ResponsiveImage;
  marqueeItems?: string[];
  productSource?: 'curated' | 'newest' | 'limited' | 'all';
  featuredProductIds?: ID[];
  maxItems?: number;
  featuredCollectionIds?: ID[];
  collectionId?: ID;
}

export interface CmsAnnouncement {
  enabled: boolean;
  text: string;
  link?: string;
}

export interface CmsAboutPage {
  heroEyebrow: string;
  heroTitleLine1: string;
  heroTitleLine2: string;
  heroImage: ResponsiveImage;
  leadStatement: string;
  craftEyebrow: string;
  craftHeading: string;
  craftBody: string;
  craftImage: ResponsiveImage;
  editionEyebrow: string;
  editionHeading: string;
  editionBody: string;
  editionCta: CmsCta;
  editionImage: ResponsiveImage;
  closingHeading: string;
  closingHeadingItalic: string;
  closingCta: CmsCta;
}

export interface CmsFooterLink {
  label: string;
  to: string;
}

export interface CmsFooterColumn {
  heading: string;
  links: CmsFooterLink[];
}

export interface CmsFooter {
  newsletterHeading: string;
  columns: CmsFooterColumn[];
  brandWordmark: string;
  copyrightText: string;
  locationsText: string;
}

export interface SiteContent {
  id: 'draft' | 'published';
  version: number;
  updatedAt: string;
  publishedAt?: string;
  announcement: CmsAnnouncement;
  heroes: CmsHeroSection[];
  homeSections: CmsHomeSection[];
  about: CmsAboutPage;
  footer: CmsFooter;
}

export interface MediaAsset {
  id: ID;
  url: string;
  name: string;
  contentType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  variant: 'desktop' | 'mobile' | 'general';
  storageProvider: 'cloudflare_r2' | 'firebase_storage' | 'server_media';
  storagePath?: string;
  storageKey?: string;
  createdAt: string;
}

