/**
 * Ticket transfer (T567) against the emulator: the move, the reissued badges,
 * the order, the history row, both emails, and every refusal.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth', () => ({ requireOrganizer: async () => 'organizer@example.com', requirePassphrase: () => false }));
vi.mock('../../apps/organizer/node_modules/next/cache.js', () => ({ revalidatePath: () => {} }));

import type { Firestore } from 'firebase-admin/firestore';
import { COLLECTIONS, DOOR_CHECK_IN_LIST_ID, EVENT_ID, SETTINGS_KEYS, SUBCOLLECTIONS } from '@kgc/shared';
import { registrationId } from '@kgc/scripts/src/lib/ids';
import { setAppAccess, transferTicket } from '@kgc/scripts/src/lib/ticket-transfer';
import { readOrderToken } from '@kgc/scripts/src/lib/order-token';
import { db as dashDb } from '@/lib/firestore';
import { transferAttendee } from '@/lib/attendee-admin';

let db: Firestore;
const FROM = 'holder@example.com';
const TO = 'friend@example.com';
const fromId = registrationId(FROM);
const toId = registrationId(TO);

async function wipe() {
  for (const c of [
    COLLECTIONS.registrations,
    COLLECTIONS.orders,
    COLLECTIONS.emailLog,
    COLLECTIONS.emailBodies,
    COLLECTIONS.auditLog,
    COLLECTIONS.ticketTransfers,
    COLLECTIONS.settings,
    COLLECTIONS.ticketTypes,
  ]) {
    const snap = await db.collection(c).get();
    await Promise.all(snap.docs.map((d) => d.ref.delete()));
  }
  const ci = await db.collection(COLLECTIONS.checkInLists).doc(DOOR_CHECK_IN_LIST_ID).collection(SUBCOLLECTIONS.checkIns).get();
  await Promise.all(ci.docs.map((d) => d.ref.delete()));
}

beforeAll(() => {
  db = dashDb() as unknown as Firestore;
});

beforeEach(async () => {
  delete process.env.RESEND_API_KEY;
  delete process.env.EMAIL_CAPTURE_DIR;
  await wipe();
  const now = new Date();
  await db.collection(COLLECTIONS.registrations).doc(fromId).set({
    eventId: EVENT_ID,
    email: FROM,
    name: 'Holder Person',
    ticketType: 'Main Conference',
    status: 'active',
    qrSecret: 'old-holder-secret',
    claimCode: 'OLD111',
    tempPassword: '123456',
    extras: [{ tierId: 'workshops', name: 'Workshops', orderId: 'ord_1' }],
    extraNames: ['Workshops'],
    createdAt: now,
    updatedAt: now,
  });
  await db.collection(COLLECTIONS.orders).doc('ord_1').set({
    eventId: EVENT_ID,
    email: FROM,
    status: 'paid',
    registrationIds: [fromId],
    extraRegistrationIds: [fromId],
    stripeCheckoutSessionId: 'cs_test_untouched',
  });
});

const reg = async (id: string) => (await db.collection(COLLECTIONS.registrations).doc(id).get()).data()!;
const mail = async () => (await db.collection(COLLECTIONS.emailLog).get()).docs.map((d) => d.data());

describe('transferTicket', () => {
  it('moves the ticket, reissues both badges and leaves the money alone', async () => {
    const out = await transferTicket(db, null, {
      fromId,
      to: { name: 'Friend Person', email: 'Friend@Example.com' },
      via: 'attendee',
      actor: 'ignored for a holder',
      refuseCheckedIn: true,
    });
    expect(out).toMatchObject({ ok: true, toId, ticketType: 'Main Conference' });

    const next = await reg(toId);
    expect(next).toMatchObject({ email: TO, name: 'Friend Person', status: 'active', transferredFrom: fromId, extraNames: ['Workshops'] });
    expect(next.qrSecret).toBeTruthy();
    expect(next.qrSecret).not.toBe('old-holder-secret');

    const old = await reg(fromId);
    expect(old).toMatchObject({ status: 'transferred', transferredTo: toId });
    expect(old.qrSecret).not.toBe('old-holder-secret');
    expect(old.claimCode).not.toBe('OLD111');
    expect(old.tempPassword).toBeUndefined();
    expect(old.extras).toBeUndefined();

    const order = (await db.collection(COLLECTIONS.orders).doc('ord_1').get()).data()!;
    expect(order.registrationIds).toEqual([fromId, toId]);
    expect(order.extraRegistrationIds).toEqual([fromId, toId]);
    expect(order.status).toBe('paid');
    expect(order.stripeCheckoutSessionId).toBe('cs_test_untouched');

    const history = (await db.collection(COLLECTIONS.ticketTransfers).get()).docs.map((d) => d.data());
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ fromRegistrationId: fromId, toRegistrationId: toId, via: 'attendee', actor: FROM, toName: 'Friend Person' });
    expect(history[0].override).toBeUndefined();

    // Both people, and nothing actually sent: there is no key.
    const rows = await mail();
    expect(rows.map((r) => [r.template, r.to, r.status]).sort()).toEqual([
      ['purchase-confirmation', TO, 'skipped'],
      ['ticket-transferred', FROM, 'skipped'],
    ]);
    expect(out.ok && out.mail).toEqual({ newHolder: 'skipped', oldHolder: 'skipped' });
  });

  it('gives the new holder a link that opens their own ticket', async () => {
    await transferTicket(db, null, { fromId, to: { name: 'Friend', email: TO }, via: 'attendee', actor: '' });
    const body = (await db.collection(COLLECTIONS.emailBodies).get()).docs
      .map((d) => d.data())
      .find((b) => b.template === 'purchase-confirmation');
    const token = /\/order\/([A-Za-z0-9_.-]+)/.exec(body?.text ?? '')?.[1];
    expect(token && readOrderToken(token)?.rid).toBe(toId);
  });

  it('reissues the secret of an address that held an old ticket, rather than reviving it', async () => {
    await db.collection(COLLECTIONS.registrations).doc(toId).set({
      eventId: EVENT_ID, email: TO, name: 'Friend', status: 'cancelled', qrSecret: 'stale-secret', claimCode: 'STALE1',
      transferredTo: 'reg_elsewhere', createdAt: new Date(), updatedAt: new Date(),
    });
    const out = await transferTicket(db, null, { fromId, to: { name: 'Friend', email: TO }, via: 'organizer', actor: 'o@x' });
    expect(out.ok).toBe(true);
    const next = await reg(toId);
    expect(next.status).toBe('active');
    expect(next.qrSecret).not.toBe('stale-secret');
    expect(next.claimCode).not.toBe('STALE1');
    expect(next.transferredTo).toBeUndefined();
  });

  it('refuses an address that already has a ticket, the same address, and a bad one', async () => {
    await db.collection(COLLECTIONS.registrations).doc(toId).set({ eventId: EVENT_ID, email: TO, status: 'active', qrSecret: 'theirs' });
    const go = (email: string) => transferTicket(db, null, { fromId, to: { name: 'X Y', email }, via: 'attendee', actor: '' });
    expect(await go(TO)).toEqual({ ok: false, reason: 'target-active' });
    expect(await go('HOLDER@example.com')).toEqual({ ok: false, reason: 'same-address' });
    expect(await go('nope')).toEqual({ ok: false, reason: 'email' });
    expect((await reg(fromId)).status).toBe('active');
    expect((await reg(toId)).qrSecret).toBe('theirs');
  });

  it("refuses the holder's own transfer once the ticket has checked in, but not an organizer's", async () => {
    await db.collection(COLLECTIONS.checkInLists).doc(DOOR_CHECK_IN_LIST_ID).collection(SUBCOLLECTIONS.checkIns).doc(fromId).set({ at: new Date() });
    expect(
      await transferTicket(db, null, { fromId, to: { name: 'F', email: TO }, via: 'attendee', actor: '', refuseCheckedIn: true }),
    ).toEqual({ ok: false, reason: 'checked-in' });
    expect((await transferTicket(db, null, { fromId, to: { name: 'F', email: TO }, via: 'organizer', actor: 'o@x' })).ok).toBe(true);
  });

  it('cannot transfer the same ticket twice, or one that is not active', async () => {
    expect((await transferTicket(db, null, { fromId, to: { name: 'F', email: TO }, via: 'attendee', actor: '' })).ok).toBe(true);
    expect(await transferTicket(db, null, { fromId, to: { name: 'G', email: 'g@example.com' }, via: 'attendee', actor: '' })).toEqual({
      ok: false,
      reason: 'inactive',
    });
    expect(await transferTicket(db, null, { fromId: 'reg_nobody', to: { name: 'G', email: 'g@example.com' }, via: 'attendee', actor: '' })).toEqual({
      ok: false,
      reason: 'not-found',
    });
  });

  it('two transfers at once give the ticket to one person', async () => {
    const results = await Promise.all([
      transferTicket(db, null, { fromId, to: { name: 'A', email: 'a1@example.com' }, via: 'attendee', actor: '' }),
      transferTicket(db, null, { fromId, to: { name: 'B', email: 'b1@example.com' }, via: 'attendee', actor: '' }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect((await db.collection(COLLECTIONS.ticketTransfers).get()).size).toBe(1);
  });
});

describe("the dashboard's transfer is the same move, and the override", () => {
  it('records an override when transfers are off', async () => {
    const out = await transferAttendee(fromId, { name: 'Friend', email: TO, title: 'CTO', company: 'Acme' }, 'organizer@example.com');
    expect(out).toMatchObject({ ok: true, registrationId: toId });
    expect(await reg(toId)).toMatchObject({ title: 'CTO', company: 'Acme', transferredFrom: fromId });
    const [row] = (await db.collection(COLLECTIONS.ticketTransfers).get()).docs.map((d) => d.data());
    expect(row).toMatchObject({ via: 'organizer', actor: 'organizer@example.com', override: true });
    const audit = (await db.collection(COLLECTIONS.auditLog).get()).docs.map((d) => d.data().action);
    expect(audit).toContain('attendee.transfer');
  });

  it('records no override inside the window', async () => {
    await db.collection(COLLECTIONS.settings).doc(SETTINGS_KEYS.registrationPolicy).set({
      eventId: EVENT_ID,
      values: { transfersEnabled: true, transferDeadline: '2099-01-01', waitlistEnabled: false, waitlistOfferHours: 48 },
    });
    await transferAttendee(fromId, { name: 'Friend', email: TO, title: '', company: '' }, 'organizer@example.com');
    const [row] = (await db.collection(COLLECTIONS.ticketTransfers).get()).docs.map((d) => d.data());
    expect(row.override).toBeUndefined();
  });
});

describe('setAppAccess', () => {
  type Claims = Record<string, unknown>;
  const fakeAuth = (claims: Claims) => {
    const calls: string[] = [];
    const auth = {
      getUserByEmail: async () => ({ uid: 'u1', customClaims: claims }),
      setCustomUserClaims: async (_uid: string, next: Claims) => void calls.push(`claims:${JSON.stringify(next)}`),
      revokeRefreshTokens: async () => void calls.push('revoke'),
    };
    return { auth: auth as never, calls };
  };

  it('takes the app from an attendee-only account with no other ticket', async () => {
    await db.collection(COLLECTIONS.registrations).doc(fromId).update({ status: 'transferred' });
    const { auth, calls } = fakeAuth({ registered: true, roles: ['attendee'] });
    expect(await setAppAccess(db, auth, FROM, false)).toBe('changed');
    expect(calls).toContain('revoke');
  });

  it('keeps it for a speaker, and for an address with another active ticket', async () => {
    const speaker = fakeAuth({ registered: true, roles: ['attendee', 'speaker'] });
    expect(await setAppAccess(db, speaker.auth, FROM, false)).toBe('kept');
    const other = fakeAuth({ registered: true, roles: ['attendee'] });
    expect(await setAppAccess(db, other.auth, FROM, false)).toBe('kept');
    expect(other.calls).toEqual([]);
  });

  it('grants it to the new holder', async () => {
    const { auth, calls } = fakeAuth({});
    expect(await setAppAccess(db, auth, TO, true)).toBe('changed');
    expect(calls[0]).toContain('"registered":true');
  });
});
