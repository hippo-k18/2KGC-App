import { describe, expect, it } from 'vitest';
import { describeFreeItemCode, freeItemCouponParams, freeItemPromoMetadata } from './discount-codes-core';

const shirt = { id: 'tshirt', name: 'T-shirt', priceCents: 3500, currency: 'usd' };

describe('free-item codes (T582)', () => {
  it("asks Stripe for the shirt's price off, on the shirt's product only", () => {
    expect(freeItemCouponParams(shirt, 'prod_shirt', 'ALUMNI', 'kgc-2027')).toEqual({
      duration: 'once',
      name: 'ALUMNI',
      amount_off: 3500,
      currency: 'usd',
      applies_to: { products: ['prod_shirt'] },
      metadata: { kgcEvent: 'kgc-2027', kgcFreeItem: 'tshirt' },
    });
    // Never a percentage: 100% off would free every shirt on the order.
    expect(freeItemCouponParams(shirt, 'prod_shirt', 'ALUMNI', 'kgc-2027')).not.toHaveProperty('percent_off');
  });

  it('marks the promotion code as this event\'s and names the item', () => {
    expect(freeItemPromoMetadata('tshirt', 'kgc-2027')).toEqual({ kgcEvent: 'kgc-2027', kgcFreeItem: 'tshirt' });
  });

  it('reads a free-shirt code back for the list', () => {
    expect(
      describeFreeItemCode({ metadata: freeItemPromoMetadata('tshirt', 'kgc-2027'), eventId: 'kgc-2027', amountOffCents: 3500, items: [shirt] }),
    ).toEqual({ discount: 'One free T-shirt', appliesTo: ['T-shirt (ticket checkout and merch page)'] });
  });

  it('warns when the shirt now costs more than the code covers', () => {
    const row = describeFreeItemCode({
      metadata: freeItemPromoMetadata('tshirt', 'kgc-2027'),
      eventId: 'kgc-2027',
      amountOffCents: 3500,
      items: [{ ...shirt, priceCents: 4000 }],
    });
    expect(row?.warning).toBe(
      'Covers $35.00, and the T-shirt now costs $40.00, so buyers pay the difference. Make a new code to give it free again.',
    );
  });

  it('leaves ticket codes and other events\' codes to the ticket description', () => {
    expect(describeFreeItemCode({ metadata: { kgcEvent: 'kgc-2027' }, eventId: 'kgc-2027', amountOffCents: 100, items: [shirt] })).toBeNull();
    expect(
      describeFreeItemCode({ metadata: freeItemPromoMetadata('tshirt', 'kgc-2026'), eventId: 'kgc-2027', amountOffCents: 3500, items: [shirt] }),
    ).toBeNull();
  });
});
