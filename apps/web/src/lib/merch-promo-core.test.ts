import { describe, expect, it } from 'vitest';
import type { MerchItem, MerchLine } from '@kgc/shared';
import { MERCH_PROMO_SPENT, MERCH_PROMO_UNKNOWN, checkMerchPromo, typedPromoCode, type PromoCodeView } from './merch-promo-core';

const NOW = Date.UTC(2026, 11, 15);
const items: MerchItem[] = [
  { id: 'socks', name: 'KGC socks', priceCents: 1500, currency: 'usd', options: [], sizes: [] },
  { id: 'tshirt', name: 'T-shirt', priceCents: 3500, currency: 'usd', options: [], sizes: ['L'], stripeProductId: 'prod_t' },
];
const shirt: MerchLine = { itemId: 'tshirt', name: 'T-shirt', size: 'L', quantity: 1, unitPriceCents: 3500 };
const socks: MerchLine = { itemId: 'socks', name: 'KGC socks', quantity: 1, unitPriceCents: 1500 };
const alumni = (over: Partial<PromoCodeView> = {}): PromoCodeView => ({
  id: 'promo_alumni',
  code: 'ALUMNI',
  active: true,
  metadata: { kgcEvent: 'kgc-2027', kgcFreeItem: 'tshirt' },
  maxRedemptions: 200,
  timesRedeemed: 3,
  expiresAt: null,
  couponValid: true,
  ...over,
});
const check = (over: Partial<Parameters<typeof checkMerchPromo>[0]> = {}) =>
  checkMerchPromo({
    typed: 'ALUMNI',
    candidates: [alumni()],
    merch: [shirt, socks],
    items,
    eventId: 'kgc-2027',
    nowMs: NOW,
    alreadyUsed: false,
    ...over,
  });

describe('checkMerchPromo (T582)', () => {
  it('accepts this event\'s T-shirt code on a cart with a shirt', () => {
    expect(check()).toEqual({ ok: true, promoId: 'promo_alumni', code: 'ALUMNI', itemId: 'tshirt' });
  });

  it('refuses a ticket code, another business\'s code and an unknown code alike', () => {
    for (const candidates of [
      [],
      [alumni({ metadata: { kgcEvent: 'kgc-2027' } })],
      [alumni({ metadata: null })],
      [alumni({ metadata: { kgcEvent: 'other', kgcFreeItem: 'tshirt' } })],
      [alumni({ code: 'OTHER' })],
    ]) {
      expect(check({ candidates })).toEqual({ ok: false, error: MERCH_PROMO_UNKNOWN });
    }
  });

  it('refuses a code that is off, expired, used up or whose coupon is gone', () => {
    for (const p of [
      alumni({ active: false }),
      alumni({ couponValid: false }),
      alumni({ expiresAt: NOW / 1000 - 1 }),
      alumni({ maxRedemptions: 3, timesRedeemed: 3 }),
    ]) {
      expect(check({ candidates: [p] })).toEqual({ ok: false, error: MERCH_PROMO_SPENT });
    }
    expect(check({ candidates: [alumni({ expiresAt: NOW / 1000 + 60 })] }).ok).toBe(true);
    expect(check({ candidates: [alumni({ maxRedemptions: null })] }).ok).toBe(true);
  });

  it('asks for a shirt when the cart has none', () => {
    expect(check({ merch: [socks] })).toEqual({
      ok: false,
      error: 'That code is for one free T-shirt. Add one to your order to use it.',
    });
  });

  it('refuses a second free shirt for the same ticket', () => {
    expect(check({ alreadyUsed: true })).toEqual({
      ok: false,
      error: 'Your ticket has already had a free T-shirt with that code. Nothing was charged.',
    });
  });
});

describe('typedPromoCode', () => {
  it('trims and upper-cases what was typed', () => {
    expect(typedPromoCode('  alumni ')).toBe('ALUMNI');
    expect(typedPromoCode(undefined)).toBe('');
    expect(typedPromoCode('x'.repeat(100))).toHaveLength(64);
  });
});
