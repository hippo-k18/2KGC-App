/**
 * T567 on the website, against the emulator: a held seat is sold out to the
 * public and on sale to its offer link, checkout carries the offer to
 * fulfilment, the waitlist form checks what it must, and the holder's
 * transfer obeys the organizers' settings.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ created: [] as { metadata: Record<string, string> }[], ip: '203.0.113.9' }));

vi.mock('../../apps/web/node_modules/next/headers.js', () => ({
  headers: async () => new Headers({ host: 'localhost:3867', 'x-forwarded-for': mocks.ip }),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock('../../apps/web/node_modules/next/navigation.js', () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error('NEXT_REDIRECT'), { url });
  },
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));
vi.mock('@/lib/data', () => ({
  ticketSalesOpen: async () => true,
  brandingSettings: async () => ({ chargeBuyerFee: false }),
}));
vi.mock('@/lib/stripe', () => ({
  stripeEnabled: () => true,
  siteOrigin: () => 'http://localhost:3867',
  stripe: () => ({
    checkout: {
      sessions: {
        create: async (params: { metadata: Record<string, string> }) => {
          mocks.created.push(params);
          const id = `cs_test_t567_${mocks.created.length}`;
          return { id, url: `https://checkout.stripe.com/c/pay/${id}` };
        },
      },
    },
  }),
}));
// No Auth emulator: the transfer's app-access step is skipped, as `null` allows.
vi.mock('@/lib/firestore', async (orig) => ({ ...(await orig<typeof import('@/lib/firestore')>()), adminAuth: () => null }));

import type { Firestore } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID, SETTINGS_KEYS } from '@kgc/shared';
import { registrationId } from '@kgc/scripts/src/lib/ids';
import { mintOrderToken } from '@kgc/scripts/src/lib/order-token';
import { offerWaitlistSeat } from '@kgc/scripts/src/lib/waitlist';
import { waitlistId } from '@kgc/scripts/src/lib/waitlist-core';
import { mintWaitlistToken } from '@kgc/scripts/src/lib/waitlist-token';
import { startCheckout } from '@/app/tickets/actions';
import { joinWaitlistAction } from '@/app/tickets/waitlist/actions';
import { transferTicketAction } from '@/app/order/[token]/transfer-actions';
import { tierById } from '@/lib/catalogue';
import { db as webDb } from '@/lib/firestore';
import { withWaitlistClaim } from '@/lib/registration-policy';

let db: Firestore;

const policy = (values: Record<string, unknown>) =>
  db.collection(COLLECTIONS.settings).doc(SETTINGS_KEYS.registrationPolicy).set({
    eventId: EVENT_ID,
    values: { transfersEnabled: false, transferDeadline: '', waitlistEnabled: false, waitlistOfferHours: 48, ...values },
  });

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Run with: npm run test:transfers-waitlist');
  db = webDb() as unknown as Firestore;
});

beforeEach(async () => {
  delete process.env.RESEND_API_KEY;
  delete process.env.EMAIL_CAPTURE_DIR;
  mocks.created.length = 0;
  mocks.ip = `203.0.113.${Math.floor(Math.random() * 200) + 1}`;
  for (const c of [
    COLLECTIONS.ticketTypes, COLLECTIONS.waitlist, COLLECTIONS.settings, COLLECTIONS.registrations,
    COLLECTIONS.orders, COLLECTIONS.ticketTransfers, COLLECTIONS.emailLog, COLLECTIONS.rateLimits, COLLECTIONS.auditLog,
  ]) {
    const snap = await db.collection(c).get();
    await Promise.all(snap.docs.map((d) => d.ref.delete()));
  }
  await db.collection(COLLECTIONS.ticketTypes).doc('main-conference').set({
    eventId: EVENT_ID, name: 'Main Conference', priceCents: 10_000, currency: 'usd', quantityTotal: 3, quantitySold: 2,
  });
});

async function heldFor(email: string) {
  await db.collection(COLLECTIONS.waitlist).doc(waitlistId(email, 'main-conference')).set({
    eventId: EVENT_ID, ticketTypeId: 'main-conference', tierName: 'Main Conference', email, name: 'W',
    status: 'waiting', createdAt: new Date(), updatedAt: new Date(),
  });
  const r = await offerWaitlistSeat(db, { id: waitlistId(email, 'main-conference'), hours: 48, actor: 'o@x' });
  expect(r.ok).toBe(true);
  return waitlistId(email, 'main-conference');
}

const buy = (extra: Record<string, string> = {}) =>
  startCheckout({}, form({ name: 'Buyer Person', email: 'buyer@example.com', tier: 'main-conference', consent: 'on', ...extra }));

describe('a held seat', () => {
  it('is sold out to the public and on sale to the offer it belongs to', async () => {
    expect((await tierById('main-conference'))?.onSale).toBe(true);
    const id = await heldFor('w@example.com');
    expect(await tierById('main-conference')).toMatchObject({ onSale: false, unavailableReason: 'Sold out' });
    expect((await withWaitlistClaim(id, () => tierById('main-conference')))?.onSale).toBe(true);
    expect((await withWaitlistClaim('wl_ffffffffffffffffffffffff', () => tierById('main-conference')))?.onSale).toBe(false);
  });

  it('cannot be bought without the link, and is bought with it, with the row named on the session', async () => {
    const id = await heldFor('w@example.com');
    const refused = await buy();
    expect(refused.error).toMatch(/sold out/i);
    expect(mocks.created).toHaveLength(0);

    await expect(buy({ waitlist: mintWaitlistToken(id) })).rejects.toMatchObject({ message: 'NEXT_REDIRECT' });
    expect(mocks.created).toHaveLength(1);
    expect(mocks.created[0].metadata).toMatchObject({ waitlistId: id, source: expect.any(String) });
  });

  it('a forged or expired link buys nothing', async () => {
    const id = await heldFor('w@example.com');
    expect((await buy({ waitlist: `${mintWaitlistToken(id).split('.')[0]}.AAAA` })).error).toMatch(/sold out/i);
    await db.collection(COLLECTIONS.waitlist).doc(id).update({ offerExpiresAt: new Date(Date.now() - 1000) });
    // Expired: the seat is back on public sale, and the link carries nothing.
    await expect(buy({ waitlist: mintWaitlistToken(id) })).rejects.toMatchObject({ message: 'NEXT_REDIRECT' });
    expect(mocks.created[0].metadata.waitlistId).toBeUndefined();
  });
});

describe('the waitlist form', () => {
  it('is closed while the waitlist is off', async () => {
    await db.collection(COLLECTIONS.ticketTypes).doc('main-conference').update({ quantitySold: 3 });
    expect(await joinWaitlistAction({}, form({ tier: 'main-conference', name: 'W P', email: 'w@example.com' }))).toEqual({
      error: 'The waitlist is not open.',
    });
  });

  it('refuses a tier that is on sale, and joins one that is sold out', async () => {
    await policy({ waitlistEnabled: true });
    expect((await joinWaitlistAction({}, form({ tier: 'main-conference', name: 'W P', email: 'w@example.com' }))).error).toMatch(/on sale/);
    await db.collection(COLLECTIONS.ticketTypes).doc('main-conference').update({ quantitySold: 3 });
    expect(await joinWaitlistAction({}, form({ tier: 'main-conference', name: 'W P', email: 'w@example.com' }))).toEqual({ ok: true, already: false });
    expect((await joinWaitlistAction({}, form({ tier: 'main-conference', name: 'W P', email: 'nope' }))).error).toMatch(/valid email/);
    expect((await joinWaitlistAction({}, form({ tier: '../orders/x', name: 'W P', email: 'w@example.com' }))).error).toBe('Choose a ticket.');
  });
});

describe("the holder's transfer", () => {
  const FROM = 'holder@example.com';
  const rid = registrationId(FROM);
  beforeEach(async () => {
    await db.collection(COLLECTIONS.registrations).doc(rid).set({
      eventId: EVENT_ID, email: FROM, name: 'Holder', ticketType: 'Main Conference', status: 'active', qrSecret: 'old',
      createdAt: new Date(), updatedAt: new Date(),
    });
  });
  const send = (token: string, extra: Record<string, string> = {}) =>
    transferTicketAction({}, form({ token, name: 'Friend Person', email: 'friend@example.com', confirm: 'on', ...extra }));

  it('is refused while transfers are off, after the deadline, without the box ticked, and with a bad token', async () => {
    const token = mintOrderToken({ rid });
    expect((await send(token)).error).toMatch(/not open/);
    await policy({ transfersEnabled: true, transferDeadline: '2020-01-01' });
    expect((await send(token)).error).toMatch(/closed on January 1, 2020/);
    await policy({ transfersEnabled: true });
    expect((await send(token, { confirm: '' })).error).toMatch(/Tick the box/);
    expect((await send(`${token}x`)).error).toMatch(/not valid/);
    expect((await db.collection(COLLECTIONS.registrations).doc(rid).get()).get('status')).toBe('active');
  });

  it('moves the ticket and reloads the same page, which now says it was transferred', async () => {
    await policy({ transfersEnabled: true, transferDeadline: '2099-12-31' });
    const token = mintOrderToken({ rid });
    await expect(send(token)).rejects.toMatchObject({ url: `/order/${encodeURIComponent(token)}` });
    expect((await db.collection(COLLECTIONS.registrations).doc(rid).get()).get('status')).toBe('transferred');
    expect((await db.collection(COLLECTIONS.registrations).doc(registrationId('friend@example.com')).get()).get('status')).toBe('active');
    const [row] = (await db.collection(COLLECTIONS.ticketTransfers).get()).docs.map((d) => d.data());
    expect(row).toMatchObject({ via: 'attendee', actor: FROM });
  });
});
