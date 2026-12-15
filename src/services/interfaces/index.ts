import type {
  AnalyticsSummary,
  AuthSession,
  Cart,
  Collection,
  CheckoutRequest,
  Customer,
  Discount,
  ID,
  InventoryItem,
  LoginRequest,
  MediaAsset,
  Order,
  OrderStatus,
  Paginated,
  PaymentSession,
  Product,
  ProductQuery,
  RegisterRequest,
  ShippingMethod,
  SiteContent,
  StoreSettings,
  Address,
} from '@/types/models';

export interface AuthService {
  login(req: LoginRequest): Promise<AuthSession>;
  loginWithGoogle?(): Promise<AuthSession>;
  register(req: RegisterRequest): Promise<AuthSession>;
  logout(): Promise<void>;
  /** Restores a session from stored credentials; resolves null when signed out. */
  getSession(): Promise<AuthSession | null>;
  updateProfile(patch: Partial<Pick<Customer, 'firstName' | 'lastName' | 'phone' | 'marketingOptIn'>>): Promise<Customer>;
  saveAddress(address: Address): Promise<Customer>;
  deleteAddress(id: ID): Promise<Customer>;
  requestPasswordReset(email: string): Promise<void>;
}

export interface ProductService {
  list(query?: ProductQuery): Promise<Paginated<Product>>;
  getBySlug(slug: string): Promise<Product>;
  getById(id: ID): Promise<Product>;
  related(productId: ID, limit?: number): Promise<Product[]>;
  listCollections(): Promise<Collection[]>;
  getCollectionBySlug(slug: string): Promise<Collection>;
  // admin
  create(input: Omit<Product, 'id' | 'createdAt' | 'updatedAt'>): Promise<Product>;
  update(id: ID, patch: Partial<Product>): Promise<Product>;
  remove(id: ID): Promise<void>;
  createCollection(input: Omit<Collection, 'id' | 'productCount'>): Promise<Collection>;
  updateCollection(id: ID, patch: Partial<Collection>): Promise<Collection>;
  removeCollection(id: ID): Promise<void>;
}

export interface CartService {
  get(): Promise<Cart>;
  addItem(variantId: ID, quantity: number): Promise<Cart>;
  updateItem(itemId: ID, quantity: number): Promise<Cart>;
  removeItem(itemId: ID): Promise<Cart>;
  applyDiscount(code: string): Promise<Cart>;
  removeDiscount(): Promise<Cart>;
  shippingMethods(country: string): Promise<ShippingMethod[]>;
  clear(): Promise<Cart>;
}

export interface OrderService {
  /** Creates a pending order from the cart. Does NOT take payment. */
  createFromCart(req: CheckoutRequest): Promise<Order>;
  getMine(id: ID): Promise<Order>;
  listMine(): Promise<Order[]>;
  // admin
  listAll(params?: { status?: OrderStatus; q?: string; page?: number; pageSize?: number }): Promise<Paginated<Order>>;
  getAny(id: ID): Promise<Order>;
  updateStatus(id: ID, status: OrderStatus, trackingNumber?: string): Promise<Order>;
}

export interface InventoryService {
  list(params?: { lowStockOnly?: boolean; q?: string }): Promise<InventoryItem[]>;
  adjust(variantId: ID, stock: number): Promise<InventoryItem>;
}

export interface PaymentService {
  /** Asks the backend to open a payment session with the payment provider. */
  createSession(orderId: ID): Promise<PaymentSession>;
  /** Reads authoritative payment state from the backend. */
  getStatus(orderId: ID): Promise<Pick<Order, 'id' | 'paymentStatus' | 'status'>>;
}

export interface CustomerService {
  list(params?: { q?: string; page?: number; pageSize?: number }): Promise<Paginated<Customer>>;
  get(id: ID): Promise<Customer>;
}

export interface DiscountService {
  list(): Promise<Discount[]>;
  create(input: Omit<Discount, 'id' | 'usageCount'>): Promise<Discount>;
  update(id: ID, patch: Partial<Discount>): Promise<Discount>;
  remove(id: ID): Promise<void>;
}

export interface AnalyticsService {
  summary(range: { from: string; to: string }): Promise<AnalyticsSummary>;
}

export interface SettingsService {
  get(): Promise<StoreSettings>;
  update(patch: Partial<StoreSettings>): Promise<StoreSettings>;
}

export interface ContactService {
  send(msg: { name: string; email: string; topic: string; message: string }): Promise<void>;
  subscribe(email: string): Promise<void>;
}

export interface CmsService {
  getPublished(): Promise<SiteContent>;
  getDraft(): Promise<SiteContent>;
  saveDraft(content: SiteContent): Promise<SiteContent>;
  publish(content?: SiteContent): Promise<SiteContent>;
}

export interface MediaCleanupResult {
  dryRun: boolean;
  scanned: number;
  referencedCount: number;
  orphaned: string[];
  deleted: string[];
  skippedTooNew: string[];
}

export interface MediaService {
  list(): Promise<MediaAsset[]>;
  upload(file: File, opts?: { folder?: string; variant?: MediaAsset['variant']; replaceKey?: string }): Promise<MediaAsset>;
  replace?(oldAsset: MediaAsset, file: File, opts?: { folder?: string; variant?: MediaAsset['variant'] }): Promise<MediaAsset>;
  remove(asset: MediaAsset): Promise<void>;
  cleanupAbandoned?(opts?: { dryRun?: boolean; minAgeMinutes?: number }): Promise<MediaCleanupResult>;
}

export interface Services {
  auth: AuthService;
  products: ProductService;
  cart: CartService;
  orders: OrderService;
  inventory: InventoryService;
  payments: PaymentService;
  customers: CustomerService;
  discounts: DiscountService;
  analytics: AnalyticsService;
  settings: SettingsService;
  contact: ContactService;
  cms: CmsService;
  media: MediaService;
}
