/**
 * Ticket transfers and the waitlist (T567): the client-side boundary.
 *
 * `ticketTransfers` (who handed a ticket to whom) and `waitlist` (names and
 * addresses waiting for a seat, and the seats held for them) are written only
 * by the website and the dashboard with the Admin SDK. Neither has a match
 * block, so default-deny is the whole defence, and these tests are what keeps
 * somebody from adding a convenient read later. A transfer itself must also
 * be impossible from the app: the rules must not let a holder repoint their
 * own registration at somebody else or mint a new badge secret.
 *
 * Run with: npm run test:rules
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  assertFails,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

const EVENT = 'kgc-2027';
let env: RulesTestEnvironment;

const CLAIMS = {
  holder: { registered: true, roles: ['attendee'], email: 'holder@kgc.test', email_verified: true },
  waiter: { registered: true, roles: ['attendee'], email: 'waiter@kgc.test', email_verified: true },
  organizer: { registered: true, roles: ['attendee', 'organizer'], email: 'o@kgc.test', email_verified: true },
  stranger: { email: 's@kgc.test', email_verified: true },
} as const;
type Who = keyof typeof CLAIMS;

const fs = (who: Who) => env.authenticatedContext(who, CLAIMS[who]).firestore() as unknown as Firestore;
const anon = () => env.unauthenticatedContext().firestore() as unknown as Firestore;
const everyone = (): [string, () => Firestore][] => [
  ['signed out', anon],
  ['a stranger', () => fs('stranger')],
  ['an attendee', () => fs('holder')],
  ['the person on the list', () => fs('waiter')],
  ['an organizer in the app', () => fs('organizer')],
];

const WL = 'wl_0123456789abcdef01234567';

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: `demo-kgc-rules-t567-${process.pid}`,
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8') },
  });
});

afterAll(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'ticketTransfers/t1'), {
      eventId: EVENT, fromRegistrationId: 'reg_a', toRegistrationId: 'reg_b',
      fromEmail: 'holder@kgc.test', toEmail: 'friend@kgc.test', toName: 'Friend', via: 'attendee', actor: 'holder@kgc.test',
    });
    await setDoc(doc(db, `waitlist/${WL}`), {
      eventId: EVENT, ticketTypeId: 'main', tierName: 'Main', email: 'waiter@kgc.test', name: 'Waiter', status: 'waiting',
    });
    await setDoc(doc(db, 'registrations/reg_a'), {
      eventId: EVENT, email: 'holder@kgc.test', name: 'Holder', status: 'active', qrSecret: 'secret-a', claimCode: 'ABC123',
    });
  });
});

describe('ticketTransfers is server-only', () => {
  for (const [who, db] of everyone()) {
    it(`${who} cannot read, list, create, change or delete a transfer`, async () => {
      await assertFails(getDoc(doc(db(), 'ticketTransfers/t1')));
      await assertFails(getDocs(query(collection(db(), 'ticketTransfers'), where('eventId', '==', EVENT))));
      await assertFails(getDocs(query(collection(db(), 'ticketTransfers'), where('fromEmail', '==', 'holder@kgc.test'))));
      await assertFails(addDoc(collection(db(), 'ticketTransfers'), { eventId: EVENT, fromRegistrationId: 'reg_a', toRegistrationId: 'reg_x' }));
      await assertFails(updateDoc(doc(db(), 'ticketTransfers/t1'), { toEmail: 'thief@kgc.test' }));
      await assertFails(deleteDoc(doc(db(), 'ticketTransfers/t1')));
    });
  }
});

describe('waitlist is server-only', () => {
  for (const [who, db] of everyone()) {
    it(`${who} cannot read, list or enumerate the waitlist`, async () => {
      await assertFails(getDoc(doc(db(), `waitlist/${WL}`)));
      await assertFails(getDocs(query(collection(db(), 'waitlist'), where('eventId', '==', EVENT))));
      await assertFails(getDocs(query(collection(db(), 'waitlist'), where('status', '==', 'offered'))));
      await assertFails(getDocs(query(collection(db(), 'waitlist'), where('email', '==', 'waiter@kgc.test'))));
    });
  }

  it('the person waiting cannot grant themselves a held seat or extend one', async () => {
    await assertFails(updateDoc(doc(fs('waiter'), `waitlist/${WL}`), { status: 'offered', offerExpiresAt: new Date(Date.now() + 1e12) }));
    await assertFails(updateDoc(doc(fs('waiter'), `waitlist/${WL}`), { status: 'purchased' }));
  });

  it('nobody can join the list from the app, bypassing the sold-out check and the rate limit', async () => {
    await assertFails(setDoc(doc(fs('holder'), 'waitlist/wl_ffffffffffffffffffffffff'), {
      eventId: EVENT, ticketTypeId: 'main', email: 'holder@kgc.test', name: 'H', status: 'offered',
    }));
    await assertFails(setDoc(doc(anon(), 'waitlist/wl_eeeeeeeeeeeeeeeeeeeeeeee'), { eventId: EVENT, status: 'waiting' }));
  });

  it('nobody can delete a row, to drop somebody else from the queue', async () => {
    await assertFails(deleteDoc(doc(fs('holder'), `waitlist/${WL}`)));
    await assertFails(deleteDoc(doc(fs('organizer'), `waitlist/${WL}`)));
  });
});

describe('a transfer cannot be done from the app', () => {
  it('the holder cannot mark their own ticket transferred or point it at somebody else', async () => {
    await assertFails(updateDoc(doc(fs('holder'), 'registrations/reg_a'), { status: 'transferred', transferredTo: 'reg_b' }));
    await assertFails(updateDoc(doc(fs('holder'), 'registrations/reg_a'), { email: 'friend@kgc.test' }));
  });

  it('the holder cannot reissue their own badge secret', async () => {
    await assertFails(updateDoc(doc(fs('holder'), 'registrations/reg_a'), { qrSecret: 'chosen-by-me' }));
  });

  it('nobody can create the new holder’s registration from the app', async () => {
    await assertFails(setDoc(doc(fs('holder'), 'registrations/reg_b'), {
      eventId: EVENT, email: 'friend@kgc.test', name: 'Friend', status: 'active', qrSecret: 'x', transferredFrom: 'reg_a',
    }));
  });

  it('a stranger cannot read the holder’s registration to learn the new badge', async () => {
    await assertFails(getDoc(doc(fs('stranger'), 'registrations/reg_a')));
    await assertFails(getDoc(doc(fs('waiter'), 'registrations/reg_a')));
  });
});
