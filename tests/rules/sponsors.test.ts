/**
 * Sponsors and sponsor onboarding (T523): the client-side boundary.
 *
 * Every sponsor-area write is the dashboard's Admin SDK and every onboarding
 * write is the website's, so the rules' job is to make sure no app account,
 * however it is badged, can do any of it. That includes an account that
 * somebody mints a `sponsorManager` role claim for by mistake: the role lives
 * on the dashboard, and in these rules it is worth nothing.
 *
 * Run with: npm run test:rules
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
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
import { getBytes, ref, uploadBytes } from 'firebase/storage';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

const EVENT = 'kgc-2027';
let env: RulesTestEnvironment;

const CLAIMS = {
  attendee: { registered: true, roles: ['attendee'], email: 'a@kgc.test', email_verified: true },
  organizer: { registered: true, roles: ['attendee', 'organizer'], email: 'o@kgc.test', email_verified: true },
  sponsorManager: { registered: true, roles: ['attendee', 'sponsorManager'], email: 'poyao@kgc.test', email_verified: true },
  stranger: { email: 's@kgc.test', email_verified: true },
} as const;
type Who = keyof typeof CLAIMS;

const fs = (who: Who) => env.authenticatedContext(who, CLAIMS[who]).firestore() as unknown as Firestore;
const st = (who: Who) => env.authenticatedContext(who, CLAIMS[who]).storage();

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: `demo-kgc-rules-sponsors-${process.pid}`,
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8') },
    storage: { rules: readFileSync(resolve(__dirname, '../../storage.rules'), 'utf8') },
  });
});

afterAll(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'sponsors/acme'), { eventId: EVENT, name: 'Acme', tier: 'gold', exhibitor: true, boothLocation: 'A1' });
    await setDoc(doc(db, 'sponsors/later'), { eventId: EVENT, name: 'Later', tier: 'gold', hidden: true });
    await setDoc(doc(db, 'sponsorContacts/acme'), {
      eventId: EVENT, sponsorId: 'acme', staff: [{ name: 'Ana', email: 'ana@acme.test' }],
    });
    await setDoc(doc(db, 'sponsorInvites/inv_1'), {
      eventId: EVENT, sponsorId: 'acme', companyName: 'Acme', tier: 'gold', status: 'submitted',
      draft: { name: 'Acme' }, expiresAt: Date.now() + 1e9,
    });
    await setDoc(doc(db, 'sessions/s1'), { eventId: EVENT, title: 'Talk', status: 'published' });
    await setDoc(doc(db, 'exhibitorListings/solo'), { eventId: EVENT, exhibitorId: 'solo', name: 'Solo' });
  });
});

describe('what the app reads for the merged Sponsors list', () => {
  it('an attendee reads and lists sponsors and exhibitor listings', async () => {
    await assertSucceeds(getDocs(query(collection(fs('attendee'), 'sponsors'), where('eventId', '==', EVENT))));
    await assertSucceeds(getDocs(query(collection(fs('attendee'), 'exhibitorListings'), where('eventId', '==', EVENT))));
  });

  it('a hidden sponsor is still readable: hiding is a display filter, documented on SponsorDoc.hidden', async () => {
    await assertSucceeds(getDoc(doc(fs('attendee'), 'sponsors/later')));
  });

  it('somebody signed in without a ticket reads no sponsors', async () => {
    await assertFails(getDoc(doc(fs('stranger'), 'sponsors/acme')));
  });
});

describe('sponsor staff and onboarding drafts are server-only', () => {
  for (const who of ['attendee', 'organizer', 'sponsorManager', 'stranger'] as Who[]) {
    it(`${who} cannot read or list sponsorContacts`, async () => {
      await assertFails(getDoc(doc(fs(who), 'sponsorContacts/acme')));
      await assertFails(getDocs(collection(fs(who), 'sponsorContacts')));
    });
    it(`${who} cannot read, list or write sponsorInvites`, async () => {
      await assertFails(getDoc(doc(fs(who), 'sponsorInvites/inv_1')));
      await assertFails(getDocs(collection(fs(who), 'sponsorInvites')));
      await assertFails(updateDoc(doc(fs(who), 'sponsorInvites/inv_1'), { status: 'approved' }));
      await assertFails(setDoc(doc(fs(who), 'sponsorInvites/inv_2'), { eventId: EVENT, status: 'invited' }));
    });
    it(`${who} cannot write sponsorContacts`, async () => {
      await assertFails(setDoc(doc(fs(who), 'sponsorContacts/acme'), { staff: [] }));
    });
  }
});

describe('a sponsorManager claim on an app account is worth nothing', () => {
  it('cannot publish, hide, archive or retag a sponsor', async () => {
    const db = fs('sponsorManager');
    await assertFails(updateDoc(doc(db, 'sponsors/acme'), { hidden: true }));
    await assertFails(updateDoc(doc(db, 'sponsors/later'), { hidden: false }));
    await assertFails(updateDoc(doc(db, 'sponsors/acme'), { exhibitor: false, tier: 'platinum' }));
    await assertFails(setDoc(doc(db, 'sponsors/new'), { eventId: EVENT, name: 'New', tier: 'gold' }));
  });

  it('cannot link a session to a sponsor or touch any other session field', async () => {
    await assertFails(updateDoc(doc(fs('sponsorManager'), 'sessions/s1'), { sponsorId: 'acme' }));
    await assertFails(updateDoc(doc(fs('sponsorManager'), 'sessions/s1'), { title: 'Mine now' }));
  });

  it('cannot post a sponsor message or an announcement', async () => {
    await assertFails(
      addDoc(collection(fs('sponsorManager'), 'announcements'), {
        eventId: EVENT, title: 'Hi', body: 'x', sponsorId: 'acme', push: false, authorId: 'sponsorManager',
      }),
    );
  });

  it('cannot read orders, ticket types, registrations of others or the audit log', async () => {
    const db = fs('sponsorManager');
    await assertFails(getDocs(collection(db, 'orders')));
    await assertFails(getDocs(collection(db, 'ticketTypes')));
    await assertFails(getDocs(collection(db, 'registrations')));
    await assertFails(getDocs(collection(db, 'auditLog')));
  });

  it('cannot write the exhibitor listing projection', async () => {
    await assertFails(setDoc(doc(fs('sponsorManager'), 'exhibitorListings/fake'), { eventId: EVENT, exhibitorId: 'fake', name: 'Fake' }));
  });
});

describe('an attendee cannot fake sponsor data', () => {
  it('cannot set sponsorId on a session or post a sponsor message', async () => {
    await assertFails(updateDoc(doc(fs('attendee'), 'sessions/s1'), { sponsorId: 'acme' }));
    await assertFails(
      addDoc(collection(fs('attendee'), 'announcements'), {
        eventId: EVENT, title: 'Free stuff', body: 'x', sponsorId: 'acme', push: false, authorId: 'attendee',
      }),
    );
  });
});

describe('storage: sponsor logos', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

  beforeEach(async () => {
    await env.clearStorage();
    await env.withSecurityRulesDisabled(async (ctx) => {
      await uploadBytes(ref(ctx.storage(), 'sponsors/acme/logo.png'), png, { contentType: 'image/png' });
      await uploadBytes(ref(ctx.storage(), 'sponsorInvites/inv_1/logo.png'), png, { contentType: 'image/png' });
    });
  });

  it('a signed-in app user reads a published sponsor logo by path', async () => {
    await assertSucceeds(getBytes(ref(st('attendee'), 'sponsors/acme/logo.png')));
  });

  it('nobody signed out reads a logo by path', async () => {
    await assertFails(getBytes(ref(env.unauthenticatedContext().storage(), 'sponsors/acme/logo.png')));
  });

  for (const who of ['attendee', 'organizer', 'sponsorManager'] as Who[]) {
    it(`${who} cannot upload or replace a sponsor logo from a client`, async () => {
      await assertFails(uploadBytes(ref(st(who), 'sponsors/acme/logo.png'), png, { contentType: 'image/png' }));
      await assertFails(uploadBytes(ref(st(who), 'sponsors/new/logo.png'), png, { contentType: 'image/png' }));
    });

    it(`${who} cannot read or write a draft logo before approval`, async () => {
      await assertFails(getBytes(ref(st(who), 'sponsorInvites/inv_1/logo.png')));
      await assertFails(uploadBytes(ref(st(who), 'sponsorInvites/inv_1/logo.png'), png, { contentType: 'image/png' }));
      await assertFails(uploadBytes(ref(st(who), 'sponsorInvites/inv_9/logo.png'), png, { contentType: 'image/png' }));
    });
  }
});
