import { describe, expect, it } from 'vitest';
import {
  describeFreeItemCode,
  freeItemCouponParams,
  freeItemPromoMetadata,
  remakePlan,
  remakeWith,
  type FreeItemPromoView,
  type RemakeStripe,
} from './discount-codes-core';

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
      'Covers $35.00, and the T-shirt now costs $40.00. The merch page refuses the code, and at ticket checkout buyers pay the difference. Remake the code to give it free again.',
    );
    expect(row?.remake).toBe(true);
  });

  it('warns after a price drop too, and offers the remake (T594)', () => {
    const row = describeFreeItemCode({
      metadata: freeItemPromoMetadata('tshirt', 'kgc-2027'),
      eventId: 'kgc-2027',
      amountOffCents: 3500,
      items: [{ ...shirt, priceCents: 2500 }],
    });
    expect(row?.warning).toBe(
      'Made when the T-shirt cost $35.00; it now costs $25.00. Still one free T-shirt per order. Remake the code to match the new price.',
    );
    expect(row?.remake).toBe(true);
  });

  it('leaves ticket codes and other events\' codes to the ticket description', () => {
    expect(describeFreeItemCode({ metadata: { kgcEvent: 'kgc-2027' }, eventId: 'kgc-2027', amountOffCents: 100, items: [shirt] })).toBeNull();
    expect(
      describeFreeItemCode({ metadata: freeItemPromoMetadata('tshirt', 'kgc-2026'), eventId: 'kgc-2027', amountOffCents: 3500, items: [shirt] }),
    ).toBeNull();
  });
});

describe('remaking a free-item code at the new price (T594)', () => {
  const NOW = Date.UTC(2026, 11, 16);
  const promo = (over: Partial<FreeItemPromoView> = {}): FreeItemPromoView => ({
    id: 'promo_old',
    code: 'ALUMNI',
    active: true,
    metadata: freeItemPromoMetadata('tshirt', 'kgc-2027'),
    maxRedemptions: 200,
    timesRedeemed: 37,
    expiresAt: NOW / 1000 + 86_400,
    amountOffCents: 3500,
    ...over,
  });
  const cheaper = { ...shirt, priceCents: 2500 };

  it('keeps the code text, what is left of the cap and the expiry', () => {
    expect(remakePlan(promo(), cheaper, 'kgc-2027', NOW)).toEqual({
      ok: true,
      itemId: 'tshirt',
      maxRedemptions: 163,
      expiresAt: NOW / 1000 + 86_400,
      active: true,
    });
    expect(remakePlan(promo({ maxRedemptions: null, expiresAt: null }), cheaper, 'kgc-2027', NOW)).toEqual({ ok: true, itemId: 'tshirt', active: true });
  });

  it('refuses when there is nothing to remake', () => {
    const err = (p: FreeItemPromoView, item = cheaper) => (remakePlan(p, item, 'kgc-2027', NOW) as { error: string }).error;
    expect(err(promo(), shirt)).toBe('This code already matches the price.');
    expect(err(promo({ timesRedeemed: 200 }))).toBe('This code is used up, so there is nothing to remake.');
    expect(err(promo({ expiresAt: NOW / 1000 - 1 }))).toBe('This code has expired.');
    expect(err(promo({ metadata: { kgcEvent: 'kgc-2027' } }))).toBe('That is not a free-item code for this event.');
    expect(remakePlan(promo(), undefined, 'kgc-2027', NOW).ok).toBe(false);
  });

  function fakeStripe(failPromo = false) {
    const calls: string[] = [];
    const s: RemakeStripe = {
      createCoupon: async (p) => (calls.push(`coupon ${p.amount_off}`), { id: 'coupon_new' }),
      deleteCoupon: async (id) => calls.push(`delete ${id}`),
      setPromoActive: async (id, active) => calls.push(`${id} ${active ? 'on' : 'off'}`),
      createPromo: async (p) => {
        calls.push(`promo ${p.code} ${p.promotion.coupon} cap ${p.max_redemptions} from ${p.metadata.kgcRemadeFrom}`);
        if (failPromo) throw new Error('Stripe refused');
        return { id: 'promo_new', code: p.code };
      },
    };
    return { s, calls };
  }

  it('makes the new coupon, switches the old code off, then makes the same code on the new coupon', async () => {
    const { s, calls } = fakeStripe();
    const plan = remakePlan(promo(), cheaper, 'kgc-2027', NOW);
    if (!plan.ok) throw new Error(plan.error);
    expect(await remakeWith(s, promo(), plan, cheaper, 'prod_shirt', 'kgc-2027')).toEqual({ id: 'promo_new', code: 'ALUMNI' });
    expect(calls).toEqual(['coupon 2500', 'promo_old off', 'promo ALUMNI coupon_new cap 163 from promo_old']);
  });

  it('puts the old code back when the new one cannot be made', async () => {
    const { s, calls } = fakeStripe(true);
    const plan = remakePlan(promo(), cheaper, 'kgc-2027', NOW);
    if (!plan.ok) throw new Error(plan.error);
    await expect(remakeWith(s, promo(), plan, cheaper, 'prod_shirt', 'kgc-2027')).rejects.toThrow('Stripe refused');
    expect(calls.slice(-2)).toEqual(['promo_old on', 'delete coupon_new']);
  });
});
