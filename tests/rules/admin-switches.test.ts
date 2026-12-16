/**
 * Admin Settings' attendee list and contact sharing switches (T599), as the
 * rules hold them through `settings/appAccess`.
 *
 * - The list switch refuses a LIST of `directory` to attendees, never a get by
 *   id, so a name in a thread, a session chat or a contact still loads.
 *   Organizers still list it.
 * - The contact switch refuses a new connect code, a new request and an
 *   acceptance. Reading, removing and noting contacts already made still work.
 * - Lead scanning and the attendee's own bookmarks are separate and unaffected.
 * - A projection without either field, or no projection at all, means on.
 *
 * Run with the T599 emulator helper, or npm run test:rules.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

const EVENT = 'kgc-2027';
let env: RulesTestEnvironment;

const CLAIMS = {
  ana: { registered: true, roles: ['attendee'], email: 'ana@kgc.test', email_verified: true },
  ben: { registered: true, roles: ['attendee'], email: 'ben@kgc.test', email_verified: true },
  org: { registered: true, roles: ['attendee', 'organizer'], email: 'org@kgc.test', email_verified: true },
  staff: { registered: true, roles: ['attendee'], email: 'sam@acme.test', email_verified: true, exhibitorStaff: ['acme'] },
  // An organizer role without the ticket claim is not an organizer.
  roleOnly: { roles: ['organizer'], email: 'r@kgc.test', email_verified: true },
} as const;
type Who = keyof typeof CLAIMS;

const fs = (who: Who) => env.authenticatedContext(who, CLAIMS[who]).firestore() as unknown as Firestore;

const ANA_CODE = 'anaanaanaanaanaanaanaanaanaana12';
const BEN_CODE = 'benbenbenbenbenbenbenbenbenbenb1';
const AB = 'ana_ben';

const card = (who: 'ana' | 'ben') => ({ name: who.toUpperCase(), email: CLAIMS[who].email });

const request = () => ({
  eventId: EVENT,
  users: ['ana', 'ben'],
  requestedBy: 'ana',
  viaCode: BEN_CODE,
  status: 'pending',
  cards: { ana: card('ana') },
  createdAt: serverTimestamp(),
});

const directoryQuery = (who: Who) =>
  getDocs(query(collection(fs(who), 'directory'), where('eventId', '==', EVENT)));

/** Writes the projection as the dashboard would, or removes it with `null`. */
async function project(values: Record<string, unknown> | null) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const ref = doc(ctx.firestore(), 'settings/appAccess');
    if (values === null) await deleteDoc(ref);
    else await setDoc(ref, { eventId: EVENT, key: 'appAccess', values });
  });
}

const BASE = { closesAtMs: 0, readOnlyFromMs: 0, messagingEnabled: true, joinCodeRequired: false };

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: `demo-kgc-rules-admin-switches-${process.pid}`,
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8') },
  });
});

afterAll(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'directory/ben'), { eventId: EVENT, uid: 'ben', name: 'Ben' });
    await setDoc(doc(db, 'directory/ana'), { eventId: EVENT, uid: 'ana', name: 'Ana' });
    await setDoc(doc(db, `connectCodes/${ANA_CODE}`), { uid: 'ana', eventId: EVENT, createdAt: new Date() });
    await setDoc(doc(db, `connectCodes/${BEN_CODE}`), { uid: 'ben', eventId: EVENT, createdAt: new Date() });
    await setDoc(doc(db, 'sponsors/acme'), { eventId: EVENT, name: 'Acme', tier: 'gold' });
    await setDoc(doc(db, 'sponsors/acme/leads/reg_1'), {
      eventId: EVENT, sponsorId: 'acme', registrationId: 'reg_1', source: 'app-scan',
      name: 'Lee', email: 'lee@x.test', scannedBy: { uid: 'staff', name: 'Sam', email: 'sam@acme.test' },
      scannedAt: new Date(), consent: { grantedAt: new Date(), wording: 'Share', source: 'badge-scan-app' },
    });
  });
});

describe('attendee list switch', () => {
  it('lists the directory with no projection, and with one written before the switch existed', async () => {
    await assertSucceeds(directoryQuery('ana'));
    await project(BASE);
    await assertSucceeds(directoryQuery('ana'));
  });

  it('lists it with the switch on', async () => {
    await project({ ...BASE, attendeeListVisible: true });
    await assertSucceeds(directoryQuery('ana'));
  });

  it('refuses an attendee the list with the switch off, filtered or not', async () => {
    await project({ ...BASE, attendeeListVisible: false });
    await assertFails(directoryQuery('ana'));
    await assertFails(getDocs(collection(fs('ana'), 'directory')));
  });

  it('still lets an organizer list it with the switch off', async () => {
    await project({ ...BASE, attendeeListVisible: false });
    await assertSucceeds(directoryQuery('org'));
    await assertFails(directoryQuery('roleOnly'));
  });

  it('still answers a get by id, which is how a name in a thread or session loads', async () => {
    await project({ ...BASE, attendeeListVisible: false });
    await assertSucceeds(getDoc(doc(fs('ana'), 'directory/ben')));
    await assertSucceeds(getDoc(doc(fs('ana'), 'directory/ana')));
  });

  it('a value that is not true is off, not a way round the switch', async () => {
    await project({ ...BASE, attendeeListVisible: 'yes' });
    await assertFails(directoryQuery('ana'));
  });

  it('does not stop an attendee keeping their own entry up to date', async () => {
    await project({ ...BASE, attendeeListVisible: false });
    await assertSucceeds(setDoc(doc(fs('ana'), 'directory/ana'), { eventId: EVENT, uid: 'ana', name: 'Ana B' }));
  });
});

describe('contact sharing switch', () => {
  const off = () => project({ ...BASE, contactSharingEnabled: false });
  const seedPending = () =>
    env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `connections/${AB}`), { ...request(), createdAt: new Date() });
    });
  const accept = { status: 'accepted', acceptedAt: serverTimestamp(), 'cards.ben': card('ben') };

  it('allows a request with no projection, with an old one, and with the switch on', async () => {
    await assertSucceeds(setDoc(doc(fs('ana'), `connections/${AB}`), request()));
    await env.withSecurityRulesDisabled((ctx) => deleteDoc(doc(ctx.firestore(), `connections/${AB}`)));
    await project(BASE);
    await assertSucceeds(setDoc(doc(fs('ana'), `connections/${AB}`), request()));
    await env.withSecurityRulesDisabled((ctx) => deleteDoc(doc(ctx.firestore(), `connections/${AB}`)));
    await project({ ...BASE, contactSharingEnabled: true });
    await assertSucceeds(setDoc(doc(fs('ana'), `connections/${AB}`), request()));
  });

  it('refuses a new connect code when off', async () => {
    const code = { uid: 'ana', eventId: EVENT, createdAt: serverTimestamp() };
    await off();
    await assertFails(setDoc(doc(fs('ana'), 'connectCodes/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'), code));
    await project({ ...BASE, contactSharingEnabled: true });
    await assertSucceeds(setDoc(doc(fs('ana'), 'connectCodes/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'), code));
  });

  it('refuses a new request when off', async () => {
    await off();
    await assertFails(setDoc(doc(fs('ana'), `connections/${AB}`), request()));
  });

  it('refuses accepting a request already sent when off', async () => {
    await seedPending();
    await off();
    await assertFails(updateDoc(doc(fs('ben'), `connections/${AB}`), accept));
    await project({ ...BASE, contactSharingEnabled: true });
    await assertSucceeds(updateDoc(doc(fs('ben'), `connections/${AB}`), accept));
  });

  it('keeps what was already shared: read, note, decline, remove and retire a code', async () => {
    await seedPending();
    await off();
    await assertSucceeds(getDoc(doc(fs('ana'), `connections/${AB}`)));
    await assertSucceeds(getDocs(query(collection(fs('ben'), 'connections'), where('users', 'array-contains', 'ben'))));
    await assertSucceeds(setDoc(doc(fs('ana'), `connections/${AB}/notes/ana`), { note: 'Met at lunch', updatedAt: serverTimestamp() }));
    await assertSucceeds(getDoc(doc(fs('ana'), `connectCodes/${BEN_CODE}`)));
    await assertSucceeds(deleteDoc(doc(fs('ana'), `connectCodes/${ANA_CODE}`)));
    await assertSucceeds(deleteDoc(doc(fs('ben'), `connections/${AB}`)));
  });

  it('does not touch lead retrieval at a sponsor booth', async () => {
    await off();
    await assertSucceeds(getDocs(collection(fs('staff'), 'sponsors/acme/leads')));
    await assertSucceeds(
      updateDoc(doc(fs('staff'), 'sponsors/acme/leads/reg_1'), {
        rating: 'hot', updatedAt: serverTimestamp(), updatedBy: 'staff',
      }),
    );
  });

  it("does not touch an attendee's own bookmarks", async () => {
    await off();
    await assertSucceeds(
      setDoc(doc(fs('ana'), 'users/ana/savedContacts/ben'), { contactUid: 'ben', savedAt: serverTimestamp() }),
    );
  });
});
