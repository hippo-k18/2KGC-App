import { describe, expect, it } from 'vitest';
import { STARTING_HOLD_MS, heldPastLimit, holdStep, merchPromoHoldId, sessionVerdict, type MerchPromoHoldDoc } from './merch-promo-hold-core';

const NOW = 1_800_000_000_000;
const hold = (over: Partial<MerchPromoHoldDoc>): MerchPromoHoldDoc => ({
  eventId: 'kgc-2027',
  registrationId: 'reg_1',
  code: 'ALUMNI',
  state: 'starting',
  nonce: 'n1',
  startedAtMs: NOW,
  ...over,
});

describe('the free-item hold, pure (T594)', () => {
  it('keys a hold by ticket and code', () => {
    expect(merchPromoHoldId('reg_1', 'alumni')).toBe('reg_1__ALUMNI');
  });

  it('takes a free hold, refuses a starting one, and checks an open one with Stripe', () => {
    expect(holdStep(undefined, NOW)).toEqual({ kind: 'take' });
    expect(holdStep(hold({}), NOW + 1000)).toEqual({ kind: 'busy' });
    expect(holdStep(hold({ state: 'open', sessionId: 'cs_1' }), NOW)).toEqual({ kind: 'check', sessionId: 'cs_1' });
  });

  it('takes over a starting hold only once any session it made has expired', () => {
    expect(holdStep(hold({}), NOW + STARTING_HOLD_MS - 1)).toEqual({ kind: 'busy' });
    expect(holdStep(hold({}), NOW + STARTING_HOLD_MS)).toEqual({ kind: 'take' });
    expect(STARTING_HOLD_MS).toBeGreaterThan(60 * 60_000);
  });

  it('puts a time limit on every hold, so none locks a ticket out for good (T601)', () => {
    expect(heldPastLimit(NOW, NOW + STARTING_HOLD_MS - 1)).toBe(false);
    expect(heldPastLimit(NOW, NOW + STARTING_HOLD_MS)).toBe(true);
  });

  it('reads the held session: expired frees, open must be expired, paid is used unless refunded', () => {
    expect(sessionVerdict('expired')).toBe('free');
    expect(sessionVerdict('open')).toBe('expire');
    expect(sessionVerdict('complete')).toBe('used');
    expect(sessionVerdict('complete', 'paid')).toBe('used');
    expect(sessionVerdict('complete', 'partially_refunded')).toBe('used');
    expect(sessionVerdict('complete', 'refunded')).toBe('free');
    expect(sessionVerdict('complete', 'cancelled')).toBe('free');
    expect(sessionVerdict(null)).toBe('used');
  });
});
