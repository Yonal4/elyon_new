import type { D1Client } from './d1';
import { getDb } from './d1';

export const D1_SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS admins (
    uid TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL,
    phone TEXT,
    marketing_opt_in INTEGER NOT NULL DEFAULT 0,
    orders_count INTEGER NOT NULL DEFAULT 0,
    total_spent_cents INTEGER NOT NULL DEFAULT 0,
    role TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'admin')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_users_email ON users (email)`,
  `CREATE INDEX IF NOT EXISTS idx_users_role ON users (role)`,

  `CREATE TABLE IF NOT EXISTS user_addresses (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL,
    line1 TEXT NOT NULL,
    line2 TEXT,
    city TEXT NOT NULL,
    region TEXT NOT NULL DEFAULT '',
    postal_code TEXT NOT NULL,
    country TEXT NOT NULL,
    phone TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_user_addresses_user ON user_addresses (user_id, sort_order)`,

  `CREATE TABLE IF NOT EXISTS collections (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    season TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    hero_image_json TEXT NOT NULL,
    mobile_hero_image_json TEXT,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
    featured INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_collections_status ON collections (status)`,

  `CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    subtitle TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    details_json TEXT NOT NULL DEFAULT '[]',
    materials TEXT NOT NULL DEFAULT '',
    care TEXT NOT NULL DEFAULT '',
    price_cents INTEGER NOT NULL,
    compare_at_price_cents INTEGER,
    category TEXT NOT NULL,
    images_json TEXT NOT NULL DEFAULT '[]',
    tags_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
    limited_edition INTEGER NOT NULL DEFAULT 0,
    edition_size INTEGER,
    is_new INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_products_status ON products (status)`,
  `CREATE INDEX IF NOT EXISTS idx_products_category ON products (category)`,

  `CREATE TABLE IF NOT EXISTS product_collections (
    product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    PRIMARY KEY (product_id, collection_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_product_collections_col ON product_collections (collection_id)`,

  `CREATE TABLE IF NOT EXISTS product_variants (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    sku TEXT NOT NULL UNIQUE,
    size TEXT NOT NULL,
    color TEXT NOT NULL,
    stock INTEGER NOT NULL DEFAULT 0,
    price_cents INTEGER,
    sort_order INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS idx_variants_product ON product_variants (product_id, sort_order)`,

  `CREATE TABLE IF NOT EXISTS carts (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    discount_code TEXT,
    updated_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS cart_items (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    product_id TEXT NOT NULL,
    variant_id TEXT NOT NULL,
    quantity INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (user_id, variant_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_cart_items_user ON cart_items (user_id)`,

  `CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    number TEXT NOT NULL UNIQUE,
    customer_id TEXT,
    email TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded')),
    payment_status TEXT NOT NULL CHECK (payment_status IN ('unpaid', 'authorized', 'paid', 'failed', 'refunded')),
    shipping_address_json TEXT NOT NULL,
    billing_address_json TEXT NOT NULL,
    shipping_method TEXT NOT NULL,
    discount_code TEXT,
    subtotal_cents INTEGER NOT NULL,
    discount_cents INTEGER NOT NULL,
    shipping_cents INTEGER NOT NULL,
    tax_cents INTEGER NOT NULL,
    total_cents INTEGER NOT NULL,
    tracking_number TEXT,
    placed_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders (customer_id, placed_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_status ON orders (status, placed_at DESC)`,

  `CREATE TABLE IF NOT EXISTS order_lines (
    id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id TEXT NOT NULL,
    variant_id TEXT NOT NULL,
    name TEXT NOT NULL,
    size TEXT NOT NULL,
    color TEXT NOT NULL,
    image_json TEXT NOT NULL,
    quantity INTEGER NOT NULL,
    unit_price_cents INTEGER NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS idx_order_lines_order ON order_lines (order_id, sort_order)`,

  `CREATE TABLE IF NOT EXISTS inventory_audits (
    id TEXT PRIMARY KEY,
    variant_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    sku TEXT NOT NULL,
    previous_stock INTEGER NOT NULL,
    new_stock INTEGER NOT NULL,
    actor_uid TEXT NOT NULL,
    actor_email TEXT,
    reason TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_inventory_audits_variant ON inventory_audits (variant_id, created_at DESC)`,

  `CREATE TABLE IF NOT EXISTS discounts (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    type TEXT NOT NULL CHECK (type IN ('percentage', 'fixed', 'free_shipping')),
    value INTEGER NOT NULL,
    min_subtotal_cents INTEGER,
    usage_limit INTEGER,
    usage_count INTEGER NOT NULL DEFAULT 0,
    starts_at TEXT NOT NULL,
    ends_at TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS store_settings (
    id TEXT PRIMARY KEY,
    store_name TEXT NOT NULL,
    support_email TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'USD',
    free_shipping_threshold_cents INTEGER NOT NULL,
    tax_rate REAL NOT NULL,
    low_stock_threshold INTEGER NOT NULL,
    maintenance_mode INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS cms_documents (
    id TEXT PRIMARY KEY CHECK (id IN ('draft', 'published')),
    version INTEGER NOT NULL,
    updated_at TEXT NOT NULL,
    published_at TEXT,
    content_json TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS media_assets (
    id TEXT PRIMARY KEY,
    url TEXT NOT NULL,
    name TEXT NOT NULL,
    content_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    width INTEGER,
    height INTEGER,
    variant TEXT NOT NULL,
    storage_provider TEXT NOT NULL,
    storage_path TEXT,
    storage_key TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_media_assets_created ON media_assets (created_at DESC)`,

  `CREATE TABLE IF NOT EXISTS payment_ledger (
    order_id TEXT PRIMARY KEY,
    owner_uid TEXT NOT NULL,
    provider TEXT NOT NULL,
    session_id TEXT,
    transaction_id TEXT,
    amount_minor INTEGER NOT NULL,
    currency TEXT NOT NULL DEFAULT 'USD',
    payment_status TEXT NOT NULL,
    order_status TEXT NOT NULL,
    refund_id TEXT,
    idempotency_key TEXT,
    session_payload_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS processed_webhooks (
    event_id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    processed_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS contact_messages (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    topic TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS newsletter_subscribers (
    email TEXT PRIMARY KEY,
    subscribed_at TEXT NOT NULL
  )`,
];

const initializedClients = new WeakSet<D1Client>();
const inFlightInit = new WeakMap<D1Client, Promise<void>>();

export async function ensureSchema(db: D1Client = getDb()): Promise<void> {
  if (initializedClients.has(db)) return;
  const inflight = inFlightInit.get(db);
  if (inflight) {
    await inflight;
    return;
  }

  const run = (async () => {
    if (db.driver === 'cloudflare_d1') {
      await db.execRaw(D1_SCHEMA_STATEMENTS.join(';\n') + ';');
    } else {
      for (const stmt of D1_SCHEMA_STATEMENTS) {
        await db.execute(stmt);
      }
    }
    initializedClients.add(db);
  })();

  inFlightInit.set(db, run);
  try {
    await run;
  } finally {
    inFlightInit.delete(db);
  }
}

export function resetSchemaCache(db: D1Client): void {
  initializedClients.delete(db);
  inFlightInit.delete(db);
}
