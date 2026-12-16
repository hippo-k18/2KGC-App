/**
 * Contact exchange and in-app lead retrieval (T563): the client boundary, with
 * the attacks named in the brief.
 *
 * - A forged connect token, or one that belongs to somebody else, cannot make
 *   a connection.
 * - Nobody can connect as someone else, connect two other people, or put
 *   another person's email on their card.
 * - A private note is readable by its writer only.
 * - Lead documents are read only by organizers and that sponsor's staff, and
 *   staff may change only the rating, tags, note and answers.
 *
 * Run with: npm run test:rules:scan-leads (private ports), or npm run test:rules.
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
  cat: { registered: true, roles: ['attendee'], email: 'cat@kgc.test', email_verified: true },
  org: { registered: true, roles: ['attendee', 'organizer'], email: 'org@kgc.test', email_verified: true },
  staff: { registered: true, roles: ['attendee'], email: 'sam@acme.test', email_verified: true, exhibitorStaff: ['acme'] },
  otherStaff: { registered: true, roles: ['attendee'], email: 'olga@beta.test', email_verified: true, exhibitorStaff: ['beta'] },
  demoStaff: { registered: true, roles: ['attendee'], email: 'demo@kgc.test', email_verified: true, demo: true, exhibitorStaff: ['acme'] },
  stranger: { email: 'x@kgc.test', email_verified: true },
} as const;
type Who = keyof typeof CLAIMS;

const fs = (who: Who) => env.authenticatedContext(who, CLAIMS[who]).firestore() as unknown as Firestore;

const ANA_CODE = 'anaanaanaanaanaanaanaanaanaana12';
const BEN_CODE = 'benbenbenbenbenbenbenbenbenbenb1';
const CAT_CODE = 'catcatcatcatcatcatcatcatcatcatc1';
const AB = 'ana_ben';

const card = (who: 'ana' | 'ben' | 'cat', extra: Record<string, unknown> = {}) => ({
  name: who.toUpperCase(),
  email: CLAIMS[who].email,
  ...extra,
});

/** Ana asks Ben, holding Ben's code. */
const request = (overrides: Record<string, unknown> = {}) => ({
  eventId: EVENT,
  users: ['ana', 'ben'],
  requestedBy: 'ana',
  viaCode: BEN_CODE,
  status: 'pending',
  cards: { ana: card('ana') },
  createdAt: serverTimestamp(),
  ...overrides,
});

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: `demo-kgc-rules-contacts-${process.pid}`,
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8') },
  });
});

afterAll(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, `connectCodes/${ANA_CODE}`), { uid: 'ana', eventId: EVENT, createdAt: new Date() });
    await setDoc(doc(db, `connectCodes/${BEN_CODE}`), { uid: 'ben', eventId: EVENT, createdAt: new Date() });
    await setDoc(doc(db, `connectCodes/${CAT_CODE}`), { uid: 'cat', eventId: EVENT, createdAt: new Date() });
    await setDoc(doc(db, 'sponsors/acme'), { eventId: EVENT, name: 'Acme', tier: 'gold' });
    await setDoc(doc(db, 'sponsors/beta'), { eventId: EVENT, name: 'Beta', tier: 'gold' });
    await setDoc(doc(db, 'sponsors/acme/leads/reg_1'), {
      eventId: EVENT, sponsorId: 'acme', registrationId: 'reg_1', source: 'app-scan',
      name: 'Lee', email: 'lee@x.test', scannedBy: { uid: 'staff', name: 'Sam', email: 'sam@acme.test' },
      scannedAt: new Date(), consent: { grantedAt: new Date(), wording: 'Share…', source: 'badge-scan-app' },
    });
    await setDoc(doc(db, 'sponsors/acme/leads/u_req'), { uid: 'u_req', name: 'Req', email: 'r@x.test', createdAt: new Date() });
    await setDoc(doc(db, 'sponsors/acme/leadSettings/config'), { eventId: EVENT, sponsorId: 'acme', qualifiers: [] });
  });
});

const seedPending = () =>
  env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), `connections/${AB}`), { ...request(), createdAt: new Date() });
  });

describe('connect codes', () => {
  it('anybody registered can get a code by id, which is what scanning it means', async () => {
    await assertSucceeds(getDoc(doc(fs('ana'), `connectCodes/${BEN_CODE}`)));
    await assertFails(getDoc(doc(fs('stranger'), `connectCodes/${BEN_CODE}`)));
  });

  it('codes cannot be listed, except your own', async () => {
    await assertFails(getDocs(collection(fs('ana'), 'connectCodes')));
    await assertFails(getDocs(query(collection(fs('ana'), 'connectCodes'), where('uid', '==', 'ben'))));
    await assertSucceeds(getDocs(query(collection(fs('ana'), 'connectCodes'), where('uid', '==', 'ana'))));
  });

  it('you create a code for yourself only, in the right shape', async () => {
    const ok = { uid: 'ana', eventId: EVENT, createdAt: serverTimestamp() };
    await assertSucceeds(setDoc(doc(fs('ana'), 'connectCodes/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'), ok));
    await assertFails(setDoc(doc(fs('ana'), 'connectCodes/BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB'), { ...ok, uid: 'ben' }));
    await assertFails(setDoc(doc(fs('ana'), 'connectCodes/short'), ok));
    await assertFails(setDoc(doc(fs('ana'), 'connectCodes/CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC'), { ...ok, extra: 1 }));
    await assertFails(setDoc(doc(fs('demoStaff'), 'connectCodes/DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD'), { ...ok, uid: 'demoStaff' }));
  });

  it("nobody can take over or delete somebody else's code", async () => {
    await assertFails(setDoc(doc(fs('ana'), `connectCodes/${BEN_CODE}`), { uid: 'ana', eventId: EVENT, createdAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(fs('ben'), `connectCodes/${BEN_CODE}`), { uid: 'ben' }));
    await assertFails(deleteDoc(doc(fs('ana'), `connectCodes/${BEN_CODE}`)));
    await assertSucceeds(deleteDoc(doc(fs('ben'), `connectCodes/${BEN_CODE}`)));
  });
});

describe('a connection request', () => {
  it('succeeds with the other person’s scanned code', async () => {
    await assertSucceeds(setDoc(doc(fs('ana'), `connections/${AB}`), request()));
  });

  it('a forged token fails', async () => {
    await assertFails(setDoc(doc(fs('ana'), `connections/${AB}`), request({ viaCode: 'ZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ' })));
    await assertFails(setDoc(doc(fs('ana'), `connections/${AB}`), request({ viaCode: 'not-a-token' })));
  });

  it("a real token that belongs to someone else fails (Cat's code, Ben's connection)", async () => {
    await assertFails(setDoc(doc(fs('ana'), `connections/${AB}`), request({ viaCode: CAT_CODE })));
  });

  it('your own code does not connect you to someone', async () => {
    await assertFails(setDoc(doc(fs('ana'), `connections/${AB}`), request({ viaCode: ANA_CODE })));
  });

  it('nobody can connect as someone else', async () => {
    // Cat writes Ana's request to Ben.
    await assertFails(setDoc(doc(fs('cat'), `connections/${AB}`), request()));
    // Ana says Ben asked.
    await assertFails(setDoc(doc(fs('ana'), `connections/${AB}`), request({ requestedBy: 'ben', viaCode: ANA_CODE })));
    // Ana writes a card for Ben.
    await assertFails(setDoc(doc(fs('ana'), `connections/${AB}`), request({ cards: { ana: card('ana'), ben: card('ben') } })));
  });

  it("a card must carry the writer's own sign-in address", async () => {
    await assertFails(setDoc(doc(fs('ana'), `connections/${AB}`), request({ cards: { ana: card('ana', { email: 'ceo@bank.test' }) } })));
    await assertFails(setDoc(doc(fs('ana'), `connections/${AB}`), request({ cards: { ana: card('ana', { phone: '1' }) } })));
    await assertFails(setDoc(doc(fs('ana'), `connections/${AB}`), request({ cards: { ana: card('ana', { company: '' }) } })));
  });

  it('cannot be created already accepted, under the wrong id, or unsorted', async () => {
    await assertFails(setDoc(doc(fs('ana'), `connections/${AB}`), request({ status: 'accepted' })));
    await assertFails(setDoc(doc(fs('ana'), 'connections/ben_ana'), request()));
    await assertFails(setDoc(doc(fs('ana'), 'connections/ben_ana'), request({ users: ['ben', 'ana'] })));
    await assertFails(setDoc(doc(fs('ana'), `connections/${AB}`), request({ createdAt: new Date(0) })));
  });

  it('the shared demo login cannot connect', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'connectCodes/EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE'), { uid: 'ana', eventId: EVENT, createdAt: new Date() });
    });
    await assertFails(
      setDoc(doc(fs('demoStaff'), 'connections/ana_demoStaff'), {
        ...request({ users: ['ana', 'demoStaff'], requestedBy: 'demoStaff', viaCode: 'EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE' }),
        cards: { demoStaff: { name: 'Demo', email: 'demo@kgc.test' } },
      }),
    );
  });

  it('a block in either direction stops it', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users/ben/blocks/ana'), { blockedUid: 'ana', createdAt: new Date() });
    });
    await assertFails(setDoc(doc(fs('ana'), `connections/${AB}`), request()));
  });
});

describe('accepting, reading and removing', () => {
  it('only the person asked can accept, adding only their own card', async () => {
    await seedPending();
    const accept = { status: 'accepted', acceptedAt: serverTimestamp(), 'cards.ben': card('ben') };
    await assertFails(updateDoc(doc(fs('ana'), `connections/${AB}`), { status: 'accepted', acceptedAt: serverTimestamp(), 'cards.ana': card('ana', { title: 'CEO' }) }));
    await assertFails(updateDoc(doc(fs('cat'), `connections/${AB}`), accept));
    await assertFails(updateDoc(doc(fs('ben'), `connections/${AB}`), { ...accept, 'cards.ana': card('ana', { title: 'Fake' }) }));
    await assertFails(updateDoc(doc(fs('ben'), `connections/${AB}`), { ...accept, requestedBy: 'ben' }));
    await assertFails(updateDoc(doc(fs('ben'), `connections/${AB}`), { ...accept, 'cards.ben': card('ben', { email: 'ana@kgc.test' }) }));
    await assertSucceeds(updateDoc(doc(fs('ben'), `connections/${AB}`), accept));
    // Accepted once; not again.
    await assertFails(updateDoc(doc(fs('ben'), `connections/${AB}`), accept));
  });

  it('is read only by the two people, by get and by the array-contains query', async () => {
    await seedPending();
    await assertSucceeds(getDoc(doc(fs('ana'), `connections/${AB}`)));
    await assertSucceeds(getDoc(doc(fs('ben'), `connections/${AB}`)));
    await assertFails(getDoc(doc(fs('cat'), `connections/${AB}`)));
    await assertFails(getDoc(doc(fs('org'), `connections/${AB}`)));
    await assertSucceeds(getDocs(query(collection(fs('ben'), 'connections'), where('users', 'array-contains', 'ben'))));
    await assertFails(getDocs(query(collection(fs('cat'), 'connections'), where('users', 'array-contains', 'ben'))));
    await assertFails(getDocs(collection(fs('cat'), 'connections')));
  });

  it('either person can remove it; nobody else', async () => {
    await seedPending();
    await assertFails(deleteDoc(doc(fs('cat'), `connections/${AB}`)));
    await assertSucceeds(deleteDoc(doc(fs('ben'), `connections/${AB}`)));
  });
});

describe('private notes', () => {
  it('only the writer reads or writes their note', async () => {
    await seedPending();
    const note = { note: 'Follow up about graphs', updatedAt: serverTimestamp() };
    await assertSucceeds(setDoc(doc(fs('ana'), `connections/${AB}/notes/ana`), note));
    await assertSucceeds(getDoc(doc(fs('ana'), `connections/${AB}/notes/ana`)));
    // The other person in the connection cannot read it.
    await assertFails(getDoc(doc(fs('ben'), `connections/${AB}/notes/ana`)));
    await assertFails(getDocs(collection(fs('ben'), `connections/${AB}/notes`)));
    // Nor an organizer, nor an outsider.
    await assertFails(getDoc(doc(fs('org'), `connections/${AB}/notes/ana`)));
    await assertFails(getDoc(doc(fs('cat'), `connections/${AB}/notes/ana`)));
    // Nobody writes into another's note.
    await assertFails(setDoc(doc(fs('ben'), `connections/${AB}/notes/ana`), note));
  });

  it('only on a connection you are in, and bounded', async () => {
    await seedPending();
    await assertFails(setDoc(doc(fs('cat'), `connections/${AB}/notes/cat`), { note: 'x', updatedAt: serverTimestamp() }));
    await assertFails(setDoc(doc(fs('ana'), `connections/${AB}/notes/ana`), { note: 'x'.repeat(1001), updatedAt: serverTimestamp() }));
    await assertFails(setDoc(doc(fs('ana'), `connections/${AB}/notes/ana`), { note: 'x', updatedAt: serverTimestamp(), extra: true }));
  });
});

describe('sponsor leads', () => {
  const lead = (who: Who, id = 'reg_1') => doc(fs(who), `sponsors/acme/leads/${id}`);
  const edit = (extra: Record<string, unknown> = {}) => ({
    rating: 'hot', tags: ['AI'], note: 'Wants a demo', answers: { q1: 'High' },
    updatedAt: serverTimestamp(), updatedBy: 'staff', ...extra,
  });

  it("this sponsor's staff and organizers read the list; nobody else", async () => {
    await assertSucceeds(getDocs(collection(fs('staff'), 'sponsors/acme/leads')));
    await assertSucceeds(getDocs(collection(fs('org'), 'sponsors/acme/leads')));
    await assertFails(getDocs(collection(fs('otherStaff'), 'sponsors/acme/leads')));
    await assertFails(getDoc(lead('otherStaff')));
    await assertFails(getDocs(collection(fs('ana'), 'sponsors/acme/leads')));
    await assertFails(getDocs(collection(fs('demoStaff'), 'sponsors/acme/leads')));
  });

  it('staff rate, tag, note and answer; nothing else', async () => {
    await assertSucceeds(updateDoc(lead('staff'), edit()));
    await assertFails(updateDoc(lead('staff'), edit({ updatedBy: 'someone' })));
    await assertFails(updateDoc(lead('staff'), edit({ rating: 'lukewarm' })));
    await assertFails(updateDoc(lead('staff'), edit({ email: 'spoof@x.test' })));
    await assertFails(updateDoc(lead('staff'), edit({ 'consent.wording': 'Anything' })));
    await assertFails(updateDoc(lead('staff'), edit({ tags: Array.from({ length: 11 }, (_, i) => `t${i}`) })));
    await assertFails(updateDoc(lead('staff'), edit({ note: 'x'.repeat(501) })));
  });

  it('tags and answers are size-checked entry by entry (T595)', async () => {
    const tags10 = Array.from({ length: 10 }, (_, i) => `tag ${i}`.padEnd(40, 'x'));
    await assertSucceeds(updateDoc(lead('staff'), edit({ tags: tags10 })));
    await assertSucceeds(updateDoc(lead('staff'), edit({ tags: [] })));
    // One long tag, in the first and in the last place.
    await assertFails(updateDoc(lead('staff'), edit({ tags: ['x'.repeat(41)] })));
    await assertFails(updateDoc(lead('staff'), edit({ tags: [...tags10.slice(0, 9), 'y'.repeat(5000)] })));
    await assertFails(updateDoc(lead('staff'), edit({ tags: ['ok', 7] })));
    await assertFails(updateDoc(lead('staff'), edit({ tags: 'AI' })));

    const answers10 = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`q${i + 1}`, 'a'.repeat(300)]));
    await assertSucceeds(updateDoc(lead('staff'), edit({ answers: answers10 })));
    await assertSucceeds(updateDoc(lead('staff'), edit({ answers: {} })));
    await assertFails(updateDoc(lead('staff'), edit({ answers: { q1: 'a'.repeat(301) } })));
    await assertFails(updateDoc(lead('staff'), edit({ answers: { ...answers10, q11: 'x' } })));
    await assertFails(updateDoc(lead('staff'), edit({ answers: { ['k'.repeat(41)]: 'x' } })));
    await assertFails(updateDoc(lead('staff'), edit({ answers: { q1: { big: 'x'.repeat(5000) } } })));
    await assertFails(updateDoc(lead('staff'), edit({ answers: { q1: 12 } })));
    await assertFails(updateDoc(lead('otherStaff'), { ...edit(), updatedBy: 'otherStaff' }));
    await assertFails(updateDoc(lead('demoStaff'), { ...edit(), updatedBy: 'demoStaff' }));
  });

  it('staff cannot create, delete, or edit an attendee-submitted request', async () => {
    await assertFails(setDoc(lead('staff', 'reg_new'), { name: 'Forged', email: 'f@x.test', source: 'app-scan' }));
    await assertFails(deleteDoc(lead('staff')));
    await assertFails(updateDoc(lead('staff', 'u_req'), edit()));
  });

  it('qualifier settings: staff and organizers read, no client writes', async () => {
    await assertSucceeds(getDoc(doc(fs('staff'), 'sponsors/acme/leadSettings/config')));
    await assertFails(getDoc(doc(fs('otherStaff'), 'sponsors/acme/leadSettings/config')));
    await assertFails(getDoc(doc(fs('ana'), 'sponsors/acme/leadSettings/config')));
    await assertFails(setDoc(doc(fs('staff'), 'sponsors/acme/leadSettings/config'), { qualifiers: [] }));
    await assertFails(setDoc(doc(fs('org'), 'sponsors/acme/leadSettings/config'), { qualifiers: [] }));
  });

  it('a forged staff claim of the wrong type is worth nothing', async () => {
    const forged = env
      .authenticatedContext('forged', { registered: true, roles: ['attendee'], email: 'f@x.test', exhibitorStaff: 'acme' })
      .firestore() as unknown as Firestore;
    await assertFails(getDocs(collection(forged, 'sponsors/acme/leads')));
  });
});
