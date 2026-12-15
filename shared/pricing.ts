import type { Cart, CartItem, Discount, Money, ShippingMethod, StoreSettings } from '../src/types/models';

export const usd = (amount: number): Money => ({ amount: Math.round(amount), currency: 'USD' });

export const DEFAULT_SETTINGS: StoreSettings = {
  storeName: 'ELYON VOSS',
  supportEmail: 'client.care@elyonvoss.example',
  currency: 'USD',
  freeShippingThreshold: usd(50000),
  taxRate: 0.2,
  lowStockThreshold: 3,
  maintenanceMode: false,
};

export function shippingTable(country: string): ShippingMethod[] {
  const domestic = country === 'US' || country === 'LK';
  return [
    {
      id: 'ship-standard',
      name: 'Standard',
      description: 'Tracked, signature on delivery',
      estimatedDays: domestic ? '3–5 business days' : '5–8 business days',
      price: usd(domestic ? 1500 : 2500),
    },
    {
      id: 'ship-express',
      name: 'Express',
      description: 'Priority courier, fully insured',
      estimatedDays: domestic ? '1–2 business days' : '2–4 business days',
      price: usd(domestic ? 3000 : 4500),
    },
  ];
}

export function computeCartTotals(
  items: CartItem[],
  settings: StoreSettings,
  discountObj?: Discount,
  shippingOverride?: number,
): Omit<Cart, 'id'> {
  const subtotal = items.reduce((s, i) => s + i.unitPrice.amount * i.quantity, 0);
  let discount = 0;
  let freeShip = false;

  if (discountObj && discountObj.active) {
    const now = Date.now();
    const starts = Date.parse(discountObj.startsAt);
    const ends = discountObj.endsAt ? Date.parse(discountObj.endsAt) : Infinity;
    const withinDates = (!Number.isNaN(starts) ? now >= starts : true) && now <= ends;
    const withinLimit = !discountObj.usageLimit || discountObj.usageCount < discountObj.usageLimit;
    const meetsMin = !discountObj.minSubtotal || subtotal >= discountObj.minSubtotal.amount;

    if (withinDates && withinLimit && meetsMin) {
      if (discountObj.type === 'percentage') {
        discount = Math.round((subtotal * discountObj.value) / 100);
      } else if (discountObj.type === 'fixed') {
        discount = Math.min(discountObj.value, subtotal);
      } else if (discountObj.type === 'free_shipping') {
        freeShip = true;
      }
    }
  }

  const shipping =
    items.length === 0
      ? 0
      : shippingOverride !== undefined
        ? freeShip
          ? 0
          : shippingOverride
        : freeShip || subtotal >= settings.freeShippingThreshold.amount
          ? 0
          : 2500;

  const taxable = Math.max(0, subtotal - discount);
  const tax = Math.round(taxable * settings.taxRate);

  return {
    items,
    discountCode: discountObj?.code,
    subtotal: usd(subtotal),
    discount: usd(discount),
    shipping: usd(shipping),
    tax: usd(tax),
    total: usd(taxable + shipping + tax),
  };
}
