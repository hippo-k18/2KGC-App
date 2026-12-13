/**
 * Sponsor banners, their counts, the report links and the booth passport
 * (T566): the client boundary, with the attacks that matter.
 *
 * - Banners are readable by registered attendees and writable by nobody.
 * - An attendee cannot stamp their own passport, edit or delete a stamp, read
 *   another person's stamps, or list stamps without filtering to themselves.
 * - The counts, the roll-up, the report links and the booth codes are
 *   server-only: no client, organizer included, reads or writes them. A
 *   readable booth code would be a free stamp; a readable report link would
 *   be every sponsor's report.
 *
 * Run with: npm run test:rules:sponsor-roi (private ports), or npm run test:rules.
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
  increment,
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
  ana: { registered: true, roles: ['attendee'], email: 'ana@kgc.test', email_verified: true },
  ben: { registered: true, roles: ['attendee'], email: 'ben@kgc.test', email_verified: true },
  org: { registered: true, roles: ['attendee', 'organizer'], email: 'org@kgc.test', email_verified: true },
  staff: { registered: true, roles: ['attendee'], email: 'sam@acme.test', email_verified: true, exhibitorStaff: ['acme'] },
  stranger: { email: 'x@kgc.test', email_verified: true },
} as const;
type Who = keyof typeof CLAIMS;

const fs = (who: Who) => env.authenticatedContext(who, CLAIMS[who]).firestore() as unknown as Firestore;
const anon = () => env.unauthenticatedContext().firestore() as unknown as Firestore;

const CODE = 'ABCD2345';
const TOKEN = 'tok_tok_tok_tok_tok_tok_tok_tok_tok_1';
const stamp = (uid: string, boothId: string, extra: Record<string, unknown> = {}) => ({
  eventId: EVENT,
  uid,
  boothId,
  boothName: boothId.toUpperCase(),
  source: 'scan',
  day: '2027-05-04',
  createdAt: new Date(),
  ...extra,
});

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: `demo-kgc-rules-sponsor-roi-${process.pid}`,
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8') },
  });
});

afterAll(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'sponsors/acme'), { eventId: EVENT, name: 'Acme', tier: 'gold' });
    await setDoc(doc(db, 'sponsorBanners/b1'), {
      eventId: EVENT, sponsorId: 'acme', imageURL: 'https://firebasestorage.googleapis.com/x', link: 'sponsor',
      placements: ['home'], active: true,
    });
    await setDoc(doc(db, 'passportStamps/ana_acme'), stamp('ana', 'acme'));
    await setDoc(doc(db, 'passportStamps/ben_acme'), stamp('ben', 'acme'));
    await setDoc(doc(db, `boothCodes/${CODE}`), { boothId: 'acme', boothName: 'Acme', kind: 'sponsor', createdAt: new Date() });
    await setDoc(doc(db, 'sponsorEvents/2027-05-04_ana'), { day: '2027-05-04', who: 'ana', counts: { 'acme|home|impression|b1': 3 } });
    await setDoc(doc(db, 'sponsorStats/acme'), { sponsorId: 'acme', days: {}, boothVisits: 2 });
    await setDoc(doc(db, `sponsorReportLinks/${TOKEN}`), { sponsorId: 'acme', createdAt: new Date() });
    await setDoc(doc(db, 'passportDraws/d1'), { eventId: EVENT, at: new Date(), by: 'org', finishers: 1, winners: [] });
  });
});

describe('sponsorBanners', () => {
  it('a registered attendee reads and lists banners', async () => {
    await assertSucceeds(getDoc(doc(fs('ana'), 'sponsorBanners/b1')));
    await assertSucceeds(getDocs(collection(fs('ana'), 'sponsorBanners')));
  });

  it('a signed-in account without the registered claim cannot, nor can anyone signed out', async () => {
    await assertFails(getDoc(doc(fs('stranger'), 'sponsorBanners/b1')));
    await assertFails(getDoc(doc(anon(), 'sponsorBanners/b1')));
  });

  it('nobody writes a banner from a client, organizers included', async () => {
    const b = { eventId: EVENT, sponsorId: 'evil', imageURL: 'https://evil.test/x.png', link: 'url', url: 'https://evil.test', placements: ['home'], active: true };
    await assertFails(setDoc(doc(fs('ana'), 'sponsorBanners/fake'), b));
    await assertFails(setDoc(doc(fs('staff'), 'sponsorBanners/fake'), b));
    await assertFails(setDoc(doc(fs('org'), 'sponsorBanners/fake'), b));
    await assertFails(updateDoc(doc(fs('staff'), 'sponsorBanners/b1'), { placements: ['home', 'agenda'] }));
    await assertFails(deleteDoc(doc(fs('org'), 'sponsorBanners/b1')));
  });
});

describe('passportStamps', () => {
  it('an attendee reads their own stamp and lists their own stamps', async () => {
    await assertSucceeds(getDoc(doc(fs('ana'), 'passportStamps/ana_acme')));
    await assertSucceeds(getDocs(query(collection(fs('ana'), 'passportStamps'), where('uid', '==', 'ana'))));
  });

  it('cannot read another person’s stamp, or list without filtering to themselves', async () => {
    await assertFails(getDoc(doc(fs('ana'), 'passportStamps/ben_acme')));
    await assertFails(getDocs(collection(fs('ana'), 'passportStamps')));
    await assertFails(getDocs(query(collection(fs('ana'), 'passportStamps'), where('uid', '==', 'ben'))));
    await assertFails(getDocs(query(collection(fs('ana'), 'passportStamps'), where('boothId', '==', 'acme'))));
  });

  it('booth staff cannot see who visited their stand stamp by stamp', async () => {
    await assertFails(getDocs(query(collection(fs('staff'), 'passportStamps'), where('boothId', '==', 'acme'))));
  });

  it('an attendee cannot stamp their own passport, even with a valid-looking stamp', async () => {
    await assertFails(setDoc(doc(fs('ana'), 'passportStamps/ana_beta'), stamp('ana', 'beta')));
    await assertFails(setDoc(doc(fs('ana'), 'passportStamps/ana_beta'), stamp('ana', 'beta', { code: CODE })));
  });

  it('cannot stamp someone else, turn a carried-over stamp into a scan, or delete one', async () => {
    await assertFails(setDoc(doc(fs('ana'), 'passportStamps/ben_beta'), stamp('ben', 'beta')));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'passportStamps/ana_beta'), stamp('ana', 'beta', { source: 'device' }));
    });
    await assertFails(updateDoc(doc(fs('ana'), 'passportStamps/ana_beta'), { source: 'scan' }));
    await assertFails(deleteDoc(doc(fs('ana'), 'passportStamps/ana_acme')));
  });

  it('organizers read every stamp but do not write from a client', async () => {
    await assertSucceeds(getDocs(collection(fs('org'), 'passportStamps')));
    await assertFails(setDoc(doc(fs('org'), 'passportStamps/ana_beta'), stamp('ana', 'beta')));
  });

  it('signed-out and unregistered accounts read nothing', async () => {
    await assertFails(getDoc(doc(anon(), 'passportStamps/ana_acme')));
    await assertFails(getDoc(doc(fs('stranger'), 'passportStamps/ana_acme')));
  });
});

describe('server-only: booth codes, counts, roll-up, report links, draws', () => {
  const paths = [
    `boothCodes/${CODE}`,
    'sponsorEvents/2027-05-04_ana',
    'sponsorStats/acme',
    `sponsorReportLinks/${TOKEN}`,
    'passportDraws/d1',
  ];

  for (const p of paths) {
    it(`${p.split('/')[0]}: no client reads, organizers included`, async () => {
      await assertFails(getDoc(doc(fs('ana'), p)));
      await assertFails(getDoc(doc(fs('staff'), p)));
      await assertFails(getDoc(doc(fs('org'), p)));
      await assertFails(getDocs(collection(fs('org'), p.split('/')[0])));
    });
  }

  it('an attendee cannot guess a booth code by reading it, or plant one', async () => {
    await assertFails(getDoc(doc(fs('ana'), 'boothCodes/ZZZZ2222')));
    await assertFails(setDoc(doc(fs('ana'), 'boothCodes/ZZZZ2222'), { boothId: 'acme', boothName: 'Acme', kind: 'sponsor', createdAt: new Date() }));
  });

  it('nobody inflates the counts or the roll-up from a client', async () => {
    await assertFails(setDoc(doc(fs('ana'), 'sponsorEvents/2027-05-04_ana'), { day: '2027-05-04', who: 'ana', counts: { 'acme|home|impression|b1': 9999 } }));
    await assertFails(updateDoc(doc(fs('ana'), 'sponsorEvents/2027-05-04_ana'), { 'counts.acme|home|impression|b1': increment(1) }));
    await assertFails(setDoc(doc(fs('staff'), 'sponsorStats/acme'), { boothVisits: 9999 }));
    await assertFails(updateDoc(doc(fs('org'), 'sponsorStats/acme'), { boothVisits: 9999 }));
  });

  it('nobody mints a report link or a draw from a client', async () => {
    await assertFails(setDoc(doc(fs('staff'), 'sponsorReportLinks/tok_mine_mine_mine_mine_mine_mine_1'), { sponsorId: 'beta', createdAt: new Date() }));
    await assertFails(setDoc(doc(fs('org'), 'passportDraws/d2'), { eventId: EVENT, at: new Date(), by: 'org', finishers: 1, winners: [{ uid: 'ana', name: 'Ana' }] }));
  });
});
