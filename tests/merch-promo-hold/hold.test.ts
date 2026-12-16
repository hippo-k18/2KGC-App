/**
 * One free item per ticket on the merch page (T594), against the Firestore
 * emulator. Before this, two merch sessions opened before either was paid
 * both passed the paid-orders check, and both could be paid. Stripe is a
 * fake that keeps each session's status, as Stripe does.
 *
 * Run with: npm run test:merch-promo-hold
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { COLLECTIONS } from '@kgc/shared';
import { db } from '@/lib/firestore';
import { orderIdFor } from '@/lib/registrations';
import { attachMerchPromoSession, releaseMerchPromo, reserveMerchPromo, type HoldSessions } from '@/lib/merch-promo-hold';
import { STARTING_HOLD_MS, merchPromoHoldId } from '@/lib/merch-promo-hold-core';

if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Run with npm run test:merch-promo-hold (needs the emulator).');

const RID = 'reg_holder';
const CODE = 'ALUMNI';

/** Stripe's sessions: `expire` works only on an open one, as Stripe's does. */
function fakeStripe() {
  const status = new Map<string, string>();
  let n = 0;
  const sessions: HoldSessions & {
    create(): string;
    pay(id: string): void;
    status: Map<string, string>;
    expired: string[];
    /** The most sessions with the code ever open at one moment: payable at once. */
    maxOpen: number;
  } = {
    status,
    expired: [],
    maxOpen: 0,
    create() {
      const id = `cs_${++n}`;
      status.set(id, 'open');
      sessions.maxOpen = Math.max(sessions.maxOpen, [...status.values()].filter((s) => s === 'open').length);
      return id;
    },
    pay(id) {
      status.set(id, 'complete');
    },
    async retrieve(id) {
      await new Promise((r) => setTimeout(r, 5));
      return { status: status.get(id) ?? null };
    },
    async expire(id) {
      await new Promise((r) => setTimeout(r, 5));
      if (status.get(id) !== 'open') throw new Error('session is not open');
      status.set(id, 'expired');
      sessions.expired.push(id);
    },
  };
  return sessions;
}

/** What `startMerchCheckout` does: hold, make a session, record it on the hold. */
async function startCheckout(stripe: ReturnType<typeof fakeStripe>) {
  const held = await reserveMerchPromo({ registrationId: RID, code: CODE, sessions: stripe });
  if (!held.ok) return { ok: false as const, reason: held.reason };
  const sessionId = stripe.create();
  const attached = await attachMerchPromoSession({ registrationId: RID, code: CODE, nonce: held.nonce, sessionId });
  if (!attached) {
    await stripe.expire(sessionId);
    return { ok: false as const, reason: 'lost' as const };
  }
  return { ok: true as const, sessionId };
}

const holdDoc = async () =>
  (await db().collection(COLLECTIONS.merchPromoHolds).doc(merchPromoHoldId(RID, CODE)).get()).data();

beforeEach(async () => {
  for (const c of [COLLECTIONS.merchPromoHolds, COLLECTIONS.orders]) {
    const snap = await db().collection(c).get();
    await Promise.all(snap.docs.map((d) => d.ref.delete()));
  }
});

describe('the race: many checkouts with the code at once for one ticket', () => {
  it('never has two sessions with the code open at once, and the hold names the one left', async () => {
    const stripe = fakeStripe();
    const results = await Promise.all(Array.from({ length: 12 }, () => startCheckout(stripe)));
    // Some are refused while another is starting; a later one replaces an
    // earlier one by expiring it first. Never two payable at one moment.
    expect(results.some((r) => r.ok)).toBe(true);
    expect(stripe.maxOpen).toBe(1);
    const open = [...stripe.status.entries()].filter(([, s]) => s === 'open').map(([id]) => id);
    expect(open).toHaveLength(1);
    expect(await holdDoc()).toMatchObject({ state: 'open', sessionId: open[0] });
    // Every session that was made and is not the open one was expired by us.
    expect(stripe.expired.length).toBe(stripe.status.size - 1);
  });

  it('two tabs, one after the other: the second expires the first, so they cannot both be paid', async () => {
    const stripe = fakeStripe();
    const a = await startCheckout(stripe);
    const b = await startCheckout(stripe);
    expect(a.ok && b.ok).toBe(true);
    const [sa, sb] = [(a as { sessionId: string }).sessionId, (b as { sessionId: string }).sessionId];
    expect(stripe.status.get(sa)).toBe('expired');
    expect(stripe.status.get(sb)).toBe('open');
    expect(await holdDoc()).toMatchObject({ sessionId: sb });
  });

  it('two new tabs racing past an open session: the old one is expired and only one stays payable', async () => {
    const stripe = fakeStripe();
    const first = await startCheckout(stripe);
    await Promise.all([startCheckout(stripe), startCheckout(stripe)]);
    expect(stripe.status.get((first as { sessionId: string }).sessionId)).toBe('expired');
    expect(stripe.maxOpen).toBe(1);
    expect([...stripe.status.values()].filter((s) => s === 'open')).toHaveLength(1);
  });

  it('and with the first one paid meanwhile, neither new tab gets a second free item', async () => {
    const stripe = fakeStripe();
    const first = await startCheckout(stripe);
    stripe.pay((first as { sessionId: string }).sessionId);
    const [b, c] = await Promise.all([startCheckout(stripe), startCheckout(stripe)]);
    expect([b, c]).toEqual([{ ok: false, reason: 'used' }, { ok: false, reason: 'used' }]);
    expect(stripe.status.size).toBe(1);
  });

  it('a request whose hold was taken over cannot attach its late session', async () => {
    const stripe = fakeStripe();
    const held = await reserveMerchPromo({ registrationId: RID, code: CODE, sessions: stripe });
    expect(held.ok).toBe(true);
    // Its hold is lost (taken over as stale); its late attach is refused.
    await db().collection(COLLECTIONS.merchPromoHolds).doc(merchPromoHoldId(RID, CODE)).update({ nonce: 'someone-else' });
    expect(
      await attachMerchPromoSession({ registrationId: RID, code: CODE, nonce: (held as { nonce: string }).nonce, sessionId: 'cs_late' }),
    ).toBe(false);
  });
});

describe('paid, refunded, expired', () => {
  it('refuses a second free item once the held session is paid, even before its order is written', async () => {
    const stripe = fakeStripe();
    const a = await startCheckout(stripe);
    stripe.pay((a as { sessionId: string }).sessionId);
    expect(await startCheckout(stripe)).toEqual({ ok: false, reason: 'used' });
    await db().collection(COLLECTIONS.orders).doc(orderIdFor((a as { sessionId: string }).sessionId)).set({ status: 'paid' });
    expect(await startCheckout(stripe)).toEqual({ ok: false, reason: 'used' });
  });

  it('frees the code again once that order is refunded', async () => {
    const stripe = fakeStripe();
    const a = await startCheckout(stripe);
    stripe.pay((a as { sessionId: string }).sessionId);
    await db().collection(COLLECTIONS.orders).doc(orderIdFor((a as { sessionId: string }).sessionId)).set({ status: 'refunded' });
    expect((await startCheckout(stripe)).ok).toBe(true);
  });

  it('the expired webhook releases the hold it names, and a late or replayed one frees nothing newer', async () => {
    const stripe = fakeStripe();
    const a = await startCheckout(stripe);
    const b = await startCheckout(stripe);
    const [sa, sb] = [(a as { sessionId: string }).sessionId, (b as { sessionId: string }).sessionId];
    // The first session's expiry arrives late: the hold now names the second.
    expect(await releaseMerchPromo({ registrationId: RID, code: CODE, sessionId: sa })).toBe(false);
    expect(await holdDoc()).toMatchObject({ sessionId: sb });
    stripe.status.set(sb, 'expired');
    expect(await releaseMerchPromo({ registrationId: RID, code: CODE, sessionId: sb })).toBe(true);
    expect(await holdDoc()).toBeUndefined();
    expect(await releaseMerchPromo({ registrationId: RID, code: CODE, sessionId: sb })).toBe(false);
  });

  it('a session that expired without its webhook frees the code on the next start', async () => {
    const stripe = fakeStripe();
    const a = await startCheckout(stripe);
    stripe.status.set((a as { sessionId: string }).sessionId, 'expired');
    expect((await startCheckout(stripe)).ok).toBe(true);
  });

  it('a request that died while starting blocks the code until any session it made has expired', async () => {
    const stripe = fakeStripe();
    const t0 = Date.now();
    expect((await reserveMerchPromo({ registrationId: RID, code: CODE, sessions: stripe, nowMs: () => t0 })).ok).toBe(true);
    expect(await reserveMerchPromo({ registrationId: RID, code: CODE, sessions: stripe, nowMs: () => t0 + 60_000 })).toEqual({
      ok: false,
      reason: 'busy',
    });
    expect((await reserveMerchPromo({ registrationId: RID, code: CODE, sessions: stripe, nowMs: () => t0 + STARTING_HOLD_MS })).ok).toBe(true);
  });

  it('a held session Stripe no longer knows locks the ticket out only until the time limit (T601)', async () => {
    const stripe = fakeStripe();
    const t0 = Date.now();
    const held = await reserveMerchPromo({ registrationId: RID, code: CODE, sessions: stripe, nowMs: () => t0 });
    expect(held.ok).toBe(true);
    await attachMerchPromoSession({ registrationId: RID, code: CODE, nonce: (held as { nonce: string }).nonce, sessionId: 'cs_gone' });
    const missing: HoldSessions = {
      retrieve: async () => {
        throw Object.assign(new Error('No such checkout.session'), { code: 'resource_missing' });
      },
      expire: async () => {
        throw new Error('No such checkout.session');
      },
    };
    // Before the limit: refused (the caller says "try again"), nothing changed.
    await expect(reserveMerchPromo({ registrationId: RID, code: CODE, sessions: missing, nowMs: () => t0 + 60_000 })).rejects.toThrow();
    await expect(
      reserveMerchPromo({ registrationId: RID, code: CODE, sessions: missing, nowMs: () => t0 + STARTING_HOLD_MS - 1 }),
    ).rejects.toThrow();
    expect(await holdDoc()).toMatchObject({ state: 'open', sessionId: 'cs_gone' });
    // At the limit that session has expired whatever Stripe says: the hold is free.
    const later = await reserveMerchPromo({ registrationId: RID, code: CODE, sessions: missing, nowMs: () => t0 + STARTING_HOLD_MS });
    expect(later.ok).toBe(true);
    expect(await holdDoc()).toMatchObject({ state: 'starting', nonce: (later as { nonce: string }).nonce });
  });

  it('an outage or any other Stripe error keeps refusing, even past the limit (T601 delta)', async () => {
    const stripe = fakeStripe();
    const t0 = Date.now();
    const held = await reserveMerchPromo({ registrationId: RID, code: CODE, sessions: stripe, nowMs: () => t0 });
    await attachMerchPromoSession({ registrationId: RID, code: CODE, nonce: (held as { nonce: string }).nonce, sessionId: 'cs_paid_maybe' });
    for (const err of [
      Object.assign(new Error('api down'), { type: 'StripeAPIError' }),
      Object.assign(new Error('net'), { type: 'StripeConnectionError' }),
      Object.assign(new Error('forbidden'), { type: 'StripePermissionError', code: 'secret_key_required' }),
    ]) {
      const down: HoldSessions = {
        retrieve: async () => {
          throw err;
        },
        expire: async () => {
          throw err;
        },
      };
      await expect(
        reserveMerchPromo({ registrationId: RID, code: CODE, sessions: down, nowMs: () => t0 + 3 * STARTING_HOLD_MS }),
      ).rejects.toThrow(err.message);
    }
    expect(await holdDoc()).toMatchObject({ state: 'open', sessionId: 'cs_paid_maybe' });
  });

  it('Stripe finds the session open, will not expire it, then says it no longer exists: free only past the limit', async () => {
    const stripe = fakeStripe();
    const t0 = Date.now();
    const held = await reserveMerchPromo({ registrationId: RID, code: CODE, sessions: stripe, nowMs: () => t0 });
    const id = stripe.create();
    await attachMerchPromoSession({ registrationId: RID, code: CODE, nonce: (held as { nonce: string }).nonce, sessionId: id });
    const missing = () => Object.assign(new Error('No such checkout.session'), { code: 'resource_missing' });
    let reads = 0;
    const flaky: HoldSessions = {
      retrieve: async () => {
        if (reads++ === 0) return { status: 'open' };
        throw missing();
      },
      expire: async () => {
        throw new Error('api down');
      },
    };
    await expect(reserveMerchPromo({ registrationId: RID, code: CODE, sessions: flaky, nowMs: () => t0 + 1000 })).rejects.toThrow();
    reads = 0;
    expect((await reserveMerchPromo({ registrationId: RID, code: CODE, sessions: flaky, nowMs: () => t0 + STARTING_HOLD_MS })).ok).toBe(true);
  });

  it('and when expire itself says the session no longer exists', async () => {
    const stripe = fakeStripe();
    const t0 = Date.now();
    const held = await reserveMerchPromo({ registrationId: RID, code: CODE, sessions: stripe, nowMs: () => t0 });
    await attachMerchPromoSession({ registrationId: RID, code: CODE, nonce: (held as { nonce: string }).nonce, sessionId: 'cs_x' });
    const odd: HoldSessions = {
      retrieve: async () => ({ status: 'open' }),
      expire: async () => {
        throw Object.assign(new Error('No such checkout.session'), { code: 'resource_missing' });
      },
    };
    await expect(reserveMerchPromo({ registrationId: RID, code: CODE, sessions: odd, nowMs: () => t0 + 1000 })).rejects.toThrow();
    expect((await reserveMerchPromo({ registrationId: RID, code: CODE, sessions: odd, nowMs: () => t0 + STARTING_HOLD_MS })).ok).toBe(true);
  });

  it('holds are per ticket and per code', async () => {
    const stripe = fakeStripe();
    expect((await reserveMerchPromo({ registrationId: RID, code: CODE, sessions: stripe })).ok).toBe(true);
    expect((await reserveMerchPromo({ registrationId: 'reg_other', code: CODE, sessions: stripe })).ok).toBe(true);
    expect((await reserveMerchPromo({ registrationId: RID, code: 'STAFF', sessions: stripe })).ok).toBe(true);
  });
});

describe('Remake on the dashboard: a double click runs one remake (T601)', () => {
  it('lets one of many simultaneous clicks through, then answers done; a failed one can be retried', async () => {
    const { claimRemake, finishRemake } = await import('../../apps/organizer/src/lib/discount-code-remake-lock');
    const store = db() as never;
    for (const d of (await db().collection(COLLECTIONS.discountCodeRemakes).get()).docs) await d.ref.delete();
    const now = Date.now();
    const claims = await Promise.all(Array.from({ length: 8 }, (_, i) => claimRemake(store, 'promo_old', `n${i}`, now)));
    expect(claims.filter((c) => c === 'claimed')).toHaveLength(1);
    expect(claims.filter((c) => c === 'running')).toHaveLength(7);
    const winner = `n${claims.indexOf('claimed')}`;
    // Another click's late finish changes nothing.
    await finishRemake(store, 'promo_old', 'n-other', null);
    expect(await claimRemake(store, 'promo_old', 'x', now)).toBe('running');
    await finishRemake(store, 'promo_old', winner, 'ALUMNI');
    expect(await claimRemake(store, 'promo_old', 'y', now)).toBe('done');

    // A remake that failed lets go, so the organizer can try again.
    expect(await claimRemake(store, 'promo_b', 'a', now)).toBe('claimed');
    await finishRemake(store, 'promo_b', 'a', null);
    expect(await claimRemake(store, 'promo_b', 'b', now)).toBe('claimed');
  });
});
