import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeCartTotals, DEFAULT_SETTINGS, shippingTable } from '../shared/pricing';
import type { Discount } from '../src/types/models';

describe('Authoritative Cart & Shipping Calculations', () => {
  it('computes subtotal, percentage discount, free shipping threshold, and tax accurately', () => {
    const discount: Discount = {
      id: 'WELCOME10',
      code: 'WELCOME10',
      type: 'percentage',
      value: 10,
      usageCount: 0,
      startsAt: '2026-01-01T00:00:00.000Z',
      active: true,
    };

    const totals = computeCartTotals(
      [
        {
          id: 'ci-1',
          productId: 'p-1',
          variantId: 'v-1',
          slug: 'monolith-overcoat',
          name: 'Monolith Overcoat',
          size: 'M',
          color: 'Black',
          image: { url: 'https://example.com/1.jpg', alt: 'Monolith' },
          unitPrice: { amount: 100000, currency: 'USD' },
          quantity: 1,
          maxQuantity: 5,
        },
      ],
      DEFAULT_SETTINGS,
      discount,
    );

    assert.equal(totals.subtotal.amount, 100000);
    assert.equal(totals.discount.amount, 10000);
    assert.equal(totals.shipping.amount, 0);
    assert.equal(totals.tax.amount, 18000);
    assert.equal(totals.total.amount, 108000);
  });

  it('returns Sri Lanka domestic shipping rates alongside international rates', () => {
    const lkMethods = shippingTable('LK');
    const gbMethods = shippingTable('GB');
    assert.equal(lkMethods[0].price.amount, 1500);
    assert.equal(gbMethods[0].price.amount, 2500);
  });
});
