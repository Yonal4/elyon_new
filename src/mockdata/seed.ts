/**
 * MOCK ONLY. Seed data used by src/services/mock. Never import this from
 * components, pages or hooks — go through the service layer instead.
 */
import type { Collection, Customer, Discount, Order, Product, ProductVariant, StoreSettings } from '@/types/models';
import { placeholderImage } from '@/content/editorialArt';

const usd = (dollars: number) => ({ amount: Math.round(dollars * 100), currency: 'USD' as const });

const SIZES_APPAREL = ['XS', 'S', 'M', 'L', 'XL'];
const SIZES_ONE = ['One size'];
const SIZES_SHOE = ['39', '40', '41', '42', '43', '44'];

function variants(sku: string, sizes: string[], colors: string[], seed: number): ProductVariant[] {
  const out: ProductVariant[] = [];
  let i = 0;
  for (const color of colors) {
    for (const size of sizes) {
      out.push({
        id: `${sku}-${color.slice(0, 3).toUpperCase()}-${size.replace(/\s/g, '')}`,
        sku: `${sku}-${color.slice(0, 3).toUpperCase()}-${size.replace(/\s/g, '')}`,
        size,
        color,
        stock: (seed * 7 + i * 3) % 11 === 0 ? 0 : 2 + ((seed + i * 5) % 14),
        });
      i++;
    }
  }
  return out;
}

interface P {
  slug: string;
  name: string;
  subtitle: string;
  category: string;
  price: number;
  compare?: number;
  collections: string[];
  sizes: string[];
  colors: string[];
  materials: string;
  limited?: number;
  isNew?: boolean;
  tags: string[];
}

const raw: P[] = [
  { slug: 'monolith-wool-overcoat', name: 'Monolith Overcoat', subtitle: 'Double-faced wool, relaxed shoulder', category: 'Outerwear', price: 1480, collections: ['c-monolith'], sizes: SIZES_APPAREL, colors: ['Black', 'Stone'], materials: '100% virgin wool, double-faced. Lined in cupro.', limited: 120, isNew: true, tags: ['coat', 'wool'] },
  { slug: 'axis-tailored-trouser', name: 'Axis Trouser', subtitle: 'Pleated, wide leg, high rise', category: 'Trousers', price: 540, collections: ['c-monolith', 'c-atelier'], sizes: SIZES_APPAREL, colors: ['Black', 'Charcoal'], materials: '98% wool, 2% elastane.', isNew: true, tags: ['trouser'] },
  { slug: 'vesper-cashmere-knit', name: 'Vesper Knit', subtitle: 'Heavyweight cashmere crewneck', category: 'Knitwear', price: 760, collections: ['c-atelier'], sizes: SIZES_APPAREL, colors: ['Ash', 'Black'], materials: '100% Mongolian cashmere, 12-gauge.', limited: 200, tags: ['knit', 'cashmere'] },
  { slug: 'obscura-leather-jacket', name: 'Obscura Jacket', subtitle: 'Vegetable-tanned lambskin', category: 'Outerwear', price: 2150, collections: ['c-monolith'], sizes: SIZES_APPAREL, colors: ['Black'], materials: 'Italian lambskin, vegetable-tanned. Silk lining.', limited: 60, isNew: true, tags: ['leather', 'jacket'] },
  { slug: 'halo-poplin-shirt', name: 'Halo Shirt', subtitle: 'Oversized Egyptian cotton poplin', category: 'Shirts', price: 390, collections: ['c-atelier'], sizes: SIZES_APPAREL, colors: ['White', 'Black'], materials: '100% Egyptian cotton poplin.', tags: ['shirt', 'cotton'] },
  { slug: 'void-heavy-tee', name: 'Void Tee', subtitle: '420gsm boxy jersey', category: 'T-shirts', price: 210, collections: ['c-essentials'], sizes: SIZES_APPAREL, colors: ['Black', 'White', 'Ash'], materials: '100% organic cotton, 420gsm.', tags: ['tee'] },
  { slug: 'umbra-hooded-sweat', name: 'Umbra Hoodie', subtitle: 'Garment-dyed brushed fleece', category: 'Sweats', price: 480, collections: ['c-essentials'], sizes: SIZES_APPAREL, colors: ['Black', 'Ash'], materials: '100% organic cotton fleece, 520gsm.', tags: ['hoodie'] },
  { slug: 'lune-slip-dress', name: 'Lune Dress', subtitle: 'Bias-cut satin, column silhouette', category: 'Dresses', price: 920, collections: ['c-atelier'], sizes: SIZES_APPAREL, colors: ['Black', 'Bone'], materials: '100% silk satin.', limited: 150, isNew: true, tags: ['dress', 'silk'] },
  { slug: 'strata-pleated-skirt', name: 'Strata Skirt', subtitle: 'Knife-pleated wool midi', category: 'Skirts', price: 640, collections: ['c-atelier'], sizes: SIZES_APPAREL, colors: ['Black', 'Charcoal'], materials: '100% wool crepe.', tags: ['skirt'] },
  { slug: 'nocturne-derby', name: 'Nocturne Derby', subtitle: 'Hand-finished calf leather', category: 'Footwear', price: 890, collections: ['c-monolith'], sizes: SIZES_SHOE, colors: ['Black'], materials: 'Calf leather upper, leather sole. Made in Portugal.', tags: ['shoes', 'leather'] },
  { slug: 'mono-chelsea-boot', name: 'Mono Chelsea', subtitle: 'Sculpted sole, polished leather', category: 'Footwear', price: 980, collections: ['c-monolith'], sizes: SIZES_SHOE, colors: ['Black'], materials: 'Calf leather, rubber sole. Made in Italy.', limited: 90, tags: ['boot', 'leather'] },
  { slug: 'eclipse-tote', name: 'Eclipse Tote', subtitle: 'Structured grain leather', category: 'Bags', price: 1260, collections: ['c-objects'], sizes: SIZES_ONE, colors: ['Black', 'Stone'], materials: 'Full-grain leather, suede lining.', limited: 100, tags: ['bag', 'leather'] },
  { slug: 'fold-card-case', name: 'Fold Card Case', subtitle: 'Minimal leather cardholder', category: 'Accessories', price: 190, collections: ['c-objects'], sizes: SIZES_ONE, colors: ['Black', 'Stone'], materials: 'Vegetable-tanned leather.', tags: ['accessory'] },
  { slug: 'ether-cashmere-scarf', name: 'Ether Scarf', subtitle: 'Featherweight cashmere wrap', category: 'Accessories', price: 420, collections: ['c-objects', 'c-atelier'], sizes: SIZES_ONE, colors: ['Ash', 'Black'], materials: '100% cashmere.', isNew: true, tags: ['scarf', 'cashmere'] },
  { slug: 'prism-sunglasses', name: 'Prism Eyewear', subtitle: 'Bio-acetate, mineral lenses', category: 'Accessories', price: 360, collections: ['c-objects'], sizes: SIZES_ONE, colors: ['Black'], materials: 'Bio-acetate frame, mineral glass lenses.', limited: 300, tags: ['eyewear'] },
  { slug: 'drift-cargo-pant', name: 'Drift Cargo', subtitle: 'Technical twill, tapered', category: 'Trousers', price: 460, compare: 580, collections: ['c-essentials'], sizes: SIZES_APPAREL, colors: ['Black', 'Stone'], materials: '64% cotton, 36% nylon twill.', tags: ['trouser'] },
  { slug: 'sable-trench', name: 'Sable Trench', subtitle: 'Waxed cotton, storm shield', category: 'Outerwear', price: 1320, collections: ['c-monolith'], sizes: SIZES_APPAREL, colors: ['Black', 'Stone'], materials: 'Waxed cotton gabardine.', tags: ['coat'] },
  { slug: 'verse-rib-tank', name: 'Verse Tank', subtitle: 'Stretch rib, second-skin fit', category: 'T-shirts', price: 140, collections: ['c-essentials'], sizes: SIZES_APPAREL, colors: ['Black', 'White'], materials: '95% cotton, 5% elastane.', tags: ['tee'] },
];

const catDetail = (c: string): string[] => [
  'Designed in Paris, made in Europe',
  c === 'Footwear' ? 'Goodyear-welted construction' : 'Hand-finished seams',
  'Numbered label on limited editions',
];

const NOW = '2026-11-01T09:00:00.000Z';

export const seedProducts: Product[] = raw.map((p, idx) => {
  const id = `p-${String(idx + 1).padStart(3, '0')}`;
  const sku = `EV${String(idx + 1).padStart(3, '0')}`;
  return {
    id,
    slug: p.slug,
    name: p.name,
    subtitle: p.subtitle,
    description: `${p.name} is cut with restraint: ${p.subtitle.toLowerCase()}. A considered silhouette designed to be worn season after season, finished by hand in small ateliers.`,
    details: catDetail(p.category),
    materials: p.materials,
    care: p.category === 'Footwear' || p.category === 'Bags' ? 'Wipe with a soft dry cloth. Condition with leather balm.' : 'Dry clean only. Store folded or on a wide hanger.',
    price: usd(p.price),
    compareAtPrice: p.compare ? usd(p.compare) : undefined,
    category: p.category,
    collectionIds: p.collections,
    images: [0, 1, 2, 3].map((v) => ({ url: placeholderImage(p.slug, 'portrait', v), alt: `${p.name} — view ${v + 1}` })),
    variants: variants(sku, p.sizes, p.colors, idx),
    tags: p.tags,
    status: 'active',
    limitedEdition: !!p.limited,
    editionSize: p.limited,
    isNew: !!p.isNew,
    createdAt: NOW,
    updatedAt: NOW,
  };
});

const colDefs: Omit<Collection, 'productCount' | 'heroImage'>[] = [
  { id: 'c-monolith', slug: 'monolith', name: 'Monolith', season: 'Winter 2026', description: 'Architectural outerwear and tailoring in deep black — built like structures, worn like shadows.', status: 'published', featured: true },
  { id: 'c-atelier', slug: 'atelier', name: 'Atelier', season: 'Winter 2026', description: 'Fluid fabrics and quiet precision. Knitwear, silk and wool cut by hand in small runs.', status: 'published', featured: true },
  { id: 'c-essentials', slug: 'essentials', name: 'Essentials', season: 'Permanent', description: 'The foundation of the wardrobe. Heavyweight jersey and brushed fleece, made to last.', status: 'published', featured: false },
  { id: 'c-objects', slug: 'objects', name: 'Objects', season: 'Winter 2026', description: 'Leather goods, scarves and eyewear — small pieces with considerable presence.', status: 'published', featured: true },
];

export const seedCollections: Collection[] = colDefs.map((c, i) => ({
  ...c,
  heroImage: { url: placeholderImage(c.slug + '-hero', 'landscape', i), alt: `${c.name} collection` },
  productCount: seedProducts.filter((p) => p.collectionIds.includes(c.id)).length,
}));

const names: [string, string][] = [
  ['Amara', 'Okafor'], ['Lucien', 'Marchetti'], ['Hana', 'Sato'], ['Noor', 'Haddad'], ['Elias', 'Lindqvist'],
  ['Sofia', 'Alvarez'], ['Kenji', 'Mori'], ['Isla', 'Whitmore'], ['Thabo', 'Dlamini'], ['Chloé', 'Beaumont'],
];

export const seedCustomers: Customer[] = [
  {
    id: 'u-admin', email: 'admin@elyonvoss.example', firstName: 'Studio', lastName: 'Admin', addresses: [], marketingOptIn: false,
    ordersCount: 0, totalSpent: usd(0), createdAt: '2026-01-05T10:00:00.000Z', role: 'admin',
  },
  ...names.map(([f, l], i): Customer => ({
    id: `u-${String(i + 1).padStart(3, '0')}`,
    email: `${f.toLowerCase().replace('é', 'e')}.${l.toLowerCase()}@example.com`,
    firstName: f,
    lastName: l,
    phone: `+44 7700 90${String(100 + i)}`,
    addresses: [
      { id: `a-${i}`, firstName: f, lastName: l, line1: `${10 + i} Mercer Street`, city: ['London', 'Paris', 'Tokyo', 'Dubai', 'Stockholm'][i % 5], region: '', postalCode: `W1${i}A 1AA`, country: ['GB', 'FR', 'JP', 'AE', 'SE'][i % 5] },
    ],
    marketingOptIn: i % 2 === 0,
    ordersCount: 0,
    totalSpent: usd(0),
    createdAt: new Date(Date.UTC(2026, 1 + (i % 10), 3 + i)).toISOString(),
    role: 'customer',
  })),
];

const statuses: Order['status'][] = ['delivered', 'delivered', 'shipped', 'processing', 'paid', 'delivered', 'cancelled', 'pending', 'delivered', 'shipped', 'delivered', 'processing'];

export const seedOrders: Order[] = statuses.map((status, i) => {
  const cust = seedCustomers[1 + (i % 10)];
  const prod = seedProducts[(i * 3) % seedProducts.length];
  const prod2 = seedProducts[(i * 5 + 2) % seedProducts.length];
  const lines = [prod, prod2].map((p, j) => ({
    productId: p.id,
    variantId: p.variants[0].id,
    name: p.name,
    size: p.variants[0].size,
    color: p.variants[0].color,
    image: p.images[0],
    quantity: j === 0 ? 1 : 1 + (i % 2),
    unitPrice: p.price,
  }));
  const subtotal = lines.reduce((s, l) => s + l.unitPrice.amount * l.quantity, 0);
  const shipping = subtotal >= 50000 ? 0 : 2500;
  const tax = Math.round(subtotal * 0.2);
  const addr = { ...cust.addresses[0] };
  return {
    id: `o-${String(i + 1).padStart(4, '0')}`,
    number: `EV-${10240 + i}`,
    customerId: cust.id,
    email: cust.email,
    status,
    paymentStatus: status === 'pending' ? 'unpaid' : status === 'cancelled' ? 'refunded' : 'paid',
    lines,
    shippingAddress: addr,
    billingAddress: addr,
    shippingMethod: 'Express',
    subtotal: { amount: subtotal, currency: 'USD' },
    discount: usd(0),
    shipping: { amount: shipping, currency: 'USD' },
    tax: { amount: tax, currency: 'USD' },
    total: { amount: subtotal + shipping + tax, currency: 'USD' },
    trackingNumber: status === 'shipped' || status === 'delivered' ? `EVT${100000 + i * 137}` : undefined,
    placedAt: new Date(Date.UTC(2026, 10, 28 - i * 2, 12, 30)).toISOString(),
  };
});

// Derive customer aggregates from seeded orders
seedOrders.forEach((o) => {
  const c = seedCustomers.find((x) => x.id === o.customerId);
  if (c && o.paymentStatus === 'paid') {
    c.ordersCount += 1;
    c.totalSpent = { amount: c.totalSpent.amount + o.total.amount, currency: 'USD' };
  }
});

export const seedDiscounts: Discount[] = [
  { id: 'd-1', code: 'WELCOME10', type: 'percentage', value: 10, usageCount: 42, startsAt: '2026-01-01T00:00:00.000Z', active: true },
  { id: 'd-2', code: 'SHIPFREE', type: 'free_shipping', value: 0, minSubtotal: usd(300), usageCount: 17, startsAt: '2026-06-01T00:00:00.000Z', active: true },
  { id: 'd-3', code: 'ATELIER150', type: 'fixed', value: 15000, minSubtotal: usd(900), usageLimit: 100, usageCount: 8, startsAt: '2026-11-01T00:00:00.000Z', endsAt: '2027-01-15T00:00:00.000Z', active: true },
];

export const seedSettings: StoreSettings = {
  storeName: 'ELYON VOSS',
  supportEmail: 'client.care@elyonvoss.example',
  currency: 'USD',
  freeShippingThreshold: usd(500),
  taxRate: 0.2,
  lowStockThreshold: 3,
  maintenanceMode: false,
};

export const seedSizes = { SIZES_APPAREL, SIZES_ONE, SIZES_SHOE };
