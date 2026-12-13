/**
 * The waitlist (T567) against the emulator: joining, the seat check before an
 * offer, holds, expiry, removal and the purchase.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID } from '@kgc/shared';
import {
  joinWaitlist,
  listWaitlist,
  markWaitlistPurchased,
  offerWaitlistSeat,
  removeFromWaitlist,
  usableOffer,
  waitlistHolds,
} from '@kgc/scripts/src/lib/waitlist';
import { waitlistId } from '@kgc/scripts/src/lib/waitlist-core';
import { readWaitlistToken } from '@kgc/scripts/src/lib/waitlist-token';
import { db as dashDb } from '@/lib/firestore';

let db: Firestore;

beforeAll(() => {
  db = dashDb() as unknown as Firestore;
});

beforeEach(async () => {
  delete process.env.RESEND_API_KEY;
  delete process.env.EMAIL_CAPTURE_DIR;
  for (const c of [COLLECTIONS.waitlist, COLLECTIONS.ticketTypes, COLLECTIONS.emailLog, COLLECTIONS.emailBodies]) {
    const snap = await db.collection(c).get();
    await Promise.all(snap.docs.map((d) => d.ref.delete()));
  }
  await db.collection(COLLECTIONS.ticketTypes).doc('main').set({ eventId: EVENT_ID, name: 'Main Conference', quantityTotal: 2, quantitySold: 2 });
});

const join = (email: string, name = 'Waiting Person') =>
  joinWaitlist(db, { tierId: 'main', tierName: 'Main Conference', email, name });
const offer = (email: string) => offerWaitlistSeat(db, { id: waitlistId(email, 'main'), hours: 48, actor: 'o@x', origin: 'http://localhost:3867' });
const templates = async () => (await db.collection(COLLECTIONS.emailLog).get()).docs.map((d) => `${d.get('template')}:${d.get('status')}`);

describe('joining', () => {
  it('is one row per address and tier, and one email', async () => {
    expect(await join('W@example.com')).toEqual({ ok: true, already: false, mail: 'skipped' });
    expect(await join('w@example.com')).toEqual({ ok: true, already: true, mail: 'not-sent' });
    const rows = await listWaitlist(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ email: 'w@example.com', status: 'waiting', tierName: 'Main Conference' });
    expect(await templates()).toEqual(['waitlist-joined:skipped']);
  });

  it('lets a removed person join again, but not one who bought', async () => {
    await join('w@example.com');
    await removeFromWaitlist(db, waitlistId('w@example.com', 'main'));
    expect((await join('w@example.com')).ok).toBe(true);
    await markWaitlistPurchased(db, waitlistId('w@example.com', 'main'), 'ord_9');
    expect(await join('w@example.com')).toEqual({ ok: false, reason: 'bought' });
  });
});

describe('offering a seat', () => {
  it('is refused while no seat is free', async () => {
    await join('w@example.com');
    expect(await offer('w@example.com')).toEqual({ ok: false, reason: 'no-seat' });
  });

  it('holds a freed seat for one person, so the next offer is refused', async () => {
    await join('a@example.com');
    await join('b@example.com');
    await db.collection(COLLECTIONS.ticketTypes).doc('main').update({ quantityTotal: 3 });

    const first = await offer('a@example.com');
    expect(first).toMatchObject({ ok: true, mail: 'skipped' });
    expect(await offer('b@example.com')).toEqual({ ok: false, reason: 'no-seat' });
    expect(await offer('a@example.com')).toEqual({ ok: false, reason: 'live-offer' });

    // Held for everybody but the offer being claimed.
    expect((await waitlistHolds(db, Date.now())).get('main')).toBe(1);
    expect((await waitlistHolds(db, Date.now(), waitlistId('a@example.com', 'main'))).get('main')).toBeUndefined();

    // The email carries a claim link for this row and tier.
    const body = (await db.collection(COLLECTIONS.emailBodies).get()).docs.map((d) => d.data()).find((b) => b.template === 'waitlist-offer');
    const link = /http:\/\/localhost:3867\/tickets\/checkout\?tier=main&w=([^\s"&]+)/.exec(body?.text ?? '');
    expect(link).not.toBeNull();
    expect(readWaitlistToken(decodeURIComponent(link![1]))).toBe(waitlistId('a@example.com', 'main'));
  });

  it('frees the seat when the hold expires, and the next person can be offered it', async () => {
    await join('a@example.com');
    await join('b@example.com');
    await db.collection(COLLECTIONS.ticketTypes).doc('main').update({ quantityTotal: 3 });
    await offer('a@example.com');
    await db.collection(COLLECTIONS.waitlist).doc(waitlistId('a@example.com', 'main')).update({ offerExpiresAt: new Date(Date.now() - 1000) });

    expect((await waitlistHolds(db, Date.now())).get('main')).toBeUndefined();
    expect(await usableOffer(db, waitlistId('a@example.com', 'main'), Date.now())).toBeNull();
    expect((await offer('b@example.com')).ok).toBe(true);
    const states = (await listWaitlist(db)).map((r) => r.status);
    expect(states).toEqual(['offered', 'offered']);
  });

  it('releases the hold when the person is removed', async () => {
    await join('a@example.com');
    await db.collection(COLLECTIONS.ticketTypes).doc('main').update({ quantityTotal: 3 });
    await offer('a@example.com');
    expect(await removeFromWaitlist(db, waitlistId('a@example.com', 'main'))).toBe(true);
    expect((await waitlistHolds(db, Date.now())).size).toBe(0);
    expect(await usableOffer(db, waitlistId('a@example.com', 'main'), Date.now())).toBeNull();
  });

  it('turns into a sale: the row stops holding and cannot be offered again', async () => {
    await join('a@example.com');
    await db.collection(COLLECTIONS.ticketTypes).doc('main').update({ quantityTotal: 3 });
    await offer('a@example.com');
    const id = waitlistId('a@example.com', 'main');
    expect(await usableOffer(db, id, Date.now(), 'main')).toMatchObject({ email: 'a@example.com' });
    expect(await usableOffer(db, id, Date.now(), 'vip')).toBeNull();

    await markWaitlistPurchased(db, id, 'ord_1');
    await markWaitlistPurchased(db, id, 'ord_2');
    const row = (await db.collection(COLLECTIONS.waitlist).doc(id).get()).data()!;
    expect(row).toMatchObject({ status: 'purchased', orderId: 'ord_1' });
    expect((await waitlistHolds(db, Date.now())).size).toBe(0);
    expect(await offer('a@example.com')).toEqual({ ok: false, reason: 'bought' });
    expect(await removeFromWaitlist(db, id)).toBe(false);
  });

  it('counts bundle sales against the seat check', async () => {
    await db.collection(COLLECTIONS.ticketTypes).doc('main').update({ quantityTotal: 3, quantitySold: 2 });
    await db.collection(COLLECTIONS.ticketTypes).doc('main-ceu').set({ eventId: EVENT_ID, name: 'Main + CEU', quantitySold: 1, bundleOf: ['main', 'ceu'] });
    await join('a@example.com');
    expect(await offer('a@example.com')).toEqual({ ok: false, reason: 'no-seat' });
  });

  it('refuses an unknown id', async () => {
    expect(await offerWaitlistSeat(db, { id: 'wl_000000000000000000000000', hours: 1, actor: 'o' })).toEqual({ ok: false, reason: 'not-found' });
  });
});
