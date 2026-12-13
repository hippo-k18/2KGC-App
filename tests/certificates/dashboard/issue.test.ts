/**
 * Certificates (T567) on the emulator: the dashboard's real save, issue and
 * Email certificates actions, against seeded registrations, check-ins,
 * sessions, survey responses and the ticket catalogue.
 *
 * Sign-in is stubbed (`requireOrganizer`, `reauthenticate`); everything else is
 * the code that runs on the dashboard. No email can leave: `RESEND_API_KEY` is
 * empty (see the config), and the one "sent" case uses `EMAIL_CAPTURE_DIR`,
 * which writes files instead and is refused whenever a key is set.
 *
 * Run with: npm run test:certificates
 */
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const ACTOR = 'owner@example.com';
const GOOD_CODE = '246810';

vi.mock('@/lib/auth', () => ({
  requireOrganizer: async () => ACTOR,
  reauthenticate: async (code: string) => code === GOOD_CODE,
}));
vi.mock('../../../apps/organizer/node_modules/next/cache.js', () => ({ revalidatePath: () => {} }));

import type { Firestore } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID, SUBCOLLECTIONS, certificateCode, certificateDocId, type CertificateDoc } from '@kgc/shared';
import { db as dashDb } from '@/lib/firestore';
import { listCertificates, listTemplates } from '@/lib/certificates';
import {
  emailCertificatesAction,
  issueTemplateAction,
  saveTemplateAction,
} from '../../../apps/organizer/src/app/(dash)/attendees/certificates/actions';

let db: Firestore;

async function wipe(collection: string) {
  const snap = await db.collection(collection).get();
  await Promise.all(snap.docs.map((d) => db.recursiveDelete(d.ref)));
}

const reg = (id: string, over: Record<string, unknown>) =>
  db.collection(COLLECTIONS.registrations).doc(id).set({
    eventId: EVENT_ID,
    emailHash: id,
    altEmails: [],
    status: 'active',
    qrSecret: `qr-${id}`,
    ticketType: 'Main Conference',
    ...over,
  });

const session = (id: string, title: string, start: string, end: string) =>
  db.collection(COLLECTIONS.sessions).doc(id).set({
    eventId: EVENT_ID,
    title,
    day: '2027-05-05',
    startsAtLocal: `2027-05-05T${start}`,
    endsAtLocal: `2027-05-05T${end}`,
    status: 'published',
  });

const checkIn = (listId: string, registrationId: string) =>
  db
    .collection(COLLECTIONS.checkInLists)
    .doc(listId)
    .collection(SUBCOLLECTIONS.checkIns)
    .doc(registrationId)
    .set({ registrationId, listId, checkedInAt: new Date(), stationId: 'desk' });

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

const save = (fields: Record<string, string>) =>
  saveTemplateAction(
    {},
    form({ signatoryName: 'Francois Scharffe', signatoryRole: 'Chair', statement: 'attended KGC 2027.', ...fields }),
  );
const issue = (templateId: string) => issueTemplateAction({}, form({ templateId }));
const cert = async (templateId: string, rid: string) =>
  (await db.collection(COLLECTIONS.certificates).doc(certificateDocId(templateId, rid)).get()).data() as
    | CertificateDoc
    | undefined;

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('FIRESTORE_EMULATOR_HOST is not set. Use: npm run test:certificates');
  expect(process.env.RESEND_API_KEY ?? '').toBe('');
  db = dashDb() as unknown as Firestore;
});

beforeEach(async () => {
  await Promise.all(
    [
      COLLECTIONS.registrations,
      COLLECTIONS.users,
      COLLECTIONS.sessions,
      COLLECTIONS.checkInLists,
      COLLECTIONS.ticketTypes,
      COLLECTIONS.surveys,
      COLLECTIONS.certificates,
      COLLECTIONS.certificateTemplates,
      COLLECTIONS.emailLog,
      COLLECTIONS.emailBodies,
      COLLECTIONS.auditLog,
    ].map(wipe),
  );

  // The catalogue: the CE add-on alone, inside a bundle, and Workshops.
  const tier = (id: string, name: string, extra: Record<string, unknown> = {}) =>
    db.collection(COLLECTIONS.ticketTypes).doc(id).set({ eventId: EVENT_ID, name, ...extra });
  await tier('main-conference', 'Main Conference');
  await tier('continuing-education', 'Continuing education units', { addOnFor: 'main-conference' });
  await tier('main-conference-continuing-education', 'Main Conference + Continuing education units', {
    bundleOf: ['main-conference', 'continuing-education'],
  });
  await tier('workshops', 'Workshops', { kind: 'extra' });

  // Ada: door + two sessions, CE bundle.  Bea: door only, plain ticket.
  // Cy: two sessions, CE add-on as an extra on the badge.  Dee: one session,
  // the add-on ticket itself.  Eve: cancelled, door + sessions.  Fay: nothing
  // scanned, answered the survey (claimed uid).  Gus: answered the survey with
  // an unclaimed account matched by profile address.
  await reg('reg_ada', { name: 'Ada', email: 'ada@example.com', ticketType: 'Main Conference + Continuing education units' });
  await reg('reg_bea', { name: 'Bea', email: 'bea@example.com' });
  await reg('reg_cy', {
    name: 'Cy',
    email: 'cy@example.com',
    extras: [{ tierId: 'continuing-education', name: 'Continuing education units', addedAt: new Date() }],
    extraNames: ['Continuing education units'],
  });
  await reg('reg_dee', { name: 'Dee', email: 'dee@example.com', ticketType: 'Continuing education units' });
  await reg('reg_eve', { name: 'Eve', email: 'eve@example.com', status: 'cancelled', ticketType: 'Main Conference + Continuing education units' });
  await reg('reg_fay', { name: 'Fay', email: 'fay@example.com', claimedByUid: 'uid_fay' });
  await reg('reg_gus', { name: 'Gus', email: 'gus@example.com' });
  await db.collection(COLLECTIONS.users).doc('uid_gus').set({ eventId: EVENT_ID, email: 'Gus@Example.com', name: 'Gus' });

  await session('s1', 'Keynote', '09:00', '10:00');
  await session('s2', 'Graph RAG', '10:30', '11:15');
  await session('s3', 'Panel', '13:00', '14:30');
  await db.collection(COLLECTIONS.checkInLists).doc('event-door').set({ eventId: EVENT_ID, name: 'Main Door', kind: 'event' });
  for (const s of ['s1', 's2', 's3']) {
    await db.collection(COLLECTIONS.checkInLists).doc(`session-${s}`).set({ eventId: EVENT_ID, name: s, kind: 'session', sessionId: s });
  }
  for (const r of ['reg_ada', 'reg_bea', 'reg_eve']) await checkIn('event-door', r);
  for (const [r, s] of [
    ['reg_ada', 's1'],
    ['reg_ada', 's2'],
    ['reg_cy', 's1'],
    ['reg_cy', 's3'],
    ['reg_dee', 's2'],
    ['reg_eve', 's1'],
    ['reg_eve', 's2'],
  ]) {
    await checkIn(`session-${s}`, r);
  }

  await db.collection(COLLECTIONS.surveys).doc('sv1').set({ eventId: EVENT_ID, title: 'Event survey', questions: [], status: 'published', responseCount: 0 });
  for (const uid of ['uid_fay', 'uid_gus', 'uid_nobody']) {
    await db.collection(COLLECTIONS.surveys).doc('sv1').collection(SUBCOLLECTIONS.responses).doc(uid).set({ uid, answers: {}, submittedAt: new Date() });
  }
});

afterAll(async () => {
  await Promise.all([COLLECTIONS.certificates, COLLECTIONS.certificateTemplates].map(wipe));
});

const holders = async (templateId: string) =>
  (await listCertificates()).filter((c) => c.templateId === templateId).map((c) => c.registrationId).sort();

describe('templates', () => {
  it('starts from the two defaults and refuses to issue one never saved', async () => {
    const templates = await listTemplates();
    expect(templates.map((t) => [t.id, t.kind, t.rule, t.saved])).toEqual([
      ['attendance', 'attendance', 'door', false],
      ['ce', 'ce', 'sessions', false],
    ]);
    expect((await issue('attendance')).error).toMatch(/Save this certificate first/);
    expect(await holders('attendance')).toEqual([]);
  });

  it('clears a survey when the rule moves back to the door', async () => {
    await save({ templateId: 'attendance', kind: 'attendance', title: 'Certificate of Attendance', rule: 'survey', surveyId: 'sv1' });
    expect((await db.collection(COLLECTIONS.certificateTemplates).doc('attendance').get()).get('surveyId')).toBe('sv1');
    await save({ templateId: 'attendance', kind: 'attendance', title: 'Certificate of Attendance', rule: 'door' });
    const t = (await db.collection(COLLECTIONS.certificateTemplates).doc('attendance').get()).data()!;
    expect(t.rule).toBe('door');
    expect(t.surveyId).toBeUndefined();
  });
});

describe('issue rules', () => {
  it('door: everyone active checked in at the main entrance', async () => {
    expect((await save({ templateId: 'attendance', kind: 'attendance', title: 'Certificate of Attendance', rule: 'door' })).ok).toBe(true);
    expect((await issue('attendance')).ok).toBe(true);
    expect(await holders('attendance')).toEqual(['reg_ada', 'reg_bea']);
    const ada = (await cert('attendance', 'reg_ada'))!;
    expect(ada).toMatchObject({
      kind: 'attendance',
      title: 'Certificate of Attendance',
      minutes: 105,
      sessionTitles: ['Keynote', 'Graph RAG'],
      signatoryName: 'Francois Scharffe',
      issuedBy: ACTOR,
      certificateCode: certificateCode('attendance__reg_ada'),
    });
    expect(ada.ceMinutes).toBeUndefined();
  });

  it('sessions: at least N session check-ins', async () => {
    await save({ templateId: 'attendance', kind: 'attendance', title: 'Certificate of Attendance', rule: 'sessions', minSessions: '2' });
    await issue('attendance');
    expect(await holders('attendance')).toEqual(['reg_ada', 'reg_cy']);
  });

  it('survey: respondents matched by claimed uid and by profile address', async () => {
    await save({ templateId: 'attendance', kind: 'attendance', title: 'Certificate of Attendance', rule: 'survey', surveyId: 'sv1' });
    await issue('attendance');
    expect(await holders('attendance')).toEqual(['reg_fay', 'reg_gus']);
  });

  it('says so, and writes nothing, when nobody qualifies', async () => {
    await save({ templateId: 'attendance', kind: 'attendance', title: 'Certificate of Attendance', rule: 'sessions', minSessions: '9' });
    expect((await issue('attendance')).error).toMatch(/Nobody meets the rule/);
    expect(await holders('attendance')).toEqual([]);
  });
});

describe('continuing education', () => {
  it('goes only to add-on holders: bundle, add-on ticket, extra on badge; never a cancelled one', async () => {
    await save({ templateId: 'ce', kind: 'ce', title: 'Certificate of Continuing Education', rule: 'sessions', minSessions: '1', ceuOnly: 'on' });
    await issue('ce');
    expect(await holders('ce')).toEqual(['reg_ada', 'reg_cy', 'reg_dee']);
  });

  it('prints scheduled hours when none are fixed, and the fixed hours when they are', async () => {
    await save({ templateId: 'ce', kind: 'ce', title: 'Certificate of Continuing Education', rule: 'sessions', minSessions: '1', ceuOnly: 'on' });
    await issue('ce');
    expect((await cert('ce', 'reg_ada'))!.ceMinutes).toBe(105);
    expect((await cert('ce', 'reg_cy'))!.ceMinutes).toBe(150);

    await save({ templateId: 'ce', kind: 'ce', title: 'Certificate of Continuing Education', rule: 'sessions', minSessions: '1', ceuOnly: 'on', ceHours: '6.5' });
    await issue('ce');
    expect((await cert('ce', 'reg_ada'))!.ceMinutes).toBe(390);
    expect((await cert('ce', 'reg_dee'))!.ceMinutes).toBe(390);
  });

  it('reaches everyone who attended when the add-on box is unticked', async () => {
    await checkIn('session-s3', 'reg_bea');
    await save({ templateId: 'ce', kind: 'ce', title: 'Certificate of Continuing Education', rule: 'sessions', minSessions: '1', ceuOnly: 'on' });
    await issue('ce');
    expect(await holders('ce')).toEqual(['reg_ada', 'reg_cy', 'reg_dee']);
    await save({ templateId: 'ce', kind: 'ce', title: 'Certificate of Continuing Education', rule: 'sessions', minSessions: '1' });
    await issue('ce');
    expect(await holders('ce')).toEqual(['reg_ada', 'reg_bea', 'reg_cy', 'reg_dee']);
  });
});

describe('re-issuing', () => {
  it('keeps the certificate ID and corrects the values', async () => {
    await save({ templateId: 'attendance', kind: 'attendance', title: 'Certificate of Attendance', rule: 'door' });
    await issue('attendance');
    const before = (await cert('attendance', 'reg_ada'))!;

    await checkIn('session-s3', 'reg_ada');
    await save({ templateId: 'attendance', kind: 'attendance', title: 'Certificate of Attendance', rule: 'door', statement: 'took part in KGC 2027.' });
    await issue('attendance');
    const after = (await cert('attendance', 'reg_ada'))!;

    expect(after.certificateCode).toBe(before.certificateCode);
    expect(after.minutes).toBe(195);
    expect(after.sessionTitles).toEqual(['Keynote', 'Graph RAG', 'Panel']);
    expect(after.statement).toBe('took part in KGC 2027.');
    const all = await db.collection(COLLECTIONS.certificates).where('registrationId', '==', 'reg_ada').get();
    expect(all.size).toBe(1);
  });
});

describe('legacy certificates', () => {
  const legacy = () =>
    db.collection(COLLECTIONS.certificates).doc('reg_bea').set({
      eventId: EVENT_ID,
      registrationId: 'reg_bea',
      name: 'Bea',
      email: 'bea@example.com',
      minutes: 60,
      sessionTitles: ['Keynote'],
      statement: 'attended KGC 2027 the old way.',
      signatoryName: 'Old Chair',
      signatoryRole: '',
      issuedAt: new Date('2027-05-07T20:00:00Z'),
      issuedBy: ACTOR,
    });

  it('lists a pre-template certificate as attendance, with a code, and seeds the default wording from it', async () => {
    await legacy();
    const rows = await listCertificates();
    expect(rows).toEqual([
      expect.objectContaining({
        id: 'reg_bea',
        templateId: 'attendance',
        kind: 'attendance',
        title: 'Certificate of Attendance',
        certificateCode: certificateCode('reg_bea'),
      }),
    ]);
    const [attendance] = await listTemplates(rows);
    expect(attendance.statement).toBe('attended KGC 2027 the old way.');
    expect(attendance.signatoryName).toBe('Old Chair');
  });

  it('is replaced in the list once the attendance template issues to the same person', async () => {
    await legacy();
    await save({ templateId: 'attendance', kind: 'attendance', title: 'Certificate of Attendance', rule: 'door' });
    await issue('attendance');
    const bea = (await listCertificates()).filter((c) => c.registrationId === 'reg_bea');
    expect(bea.map((c) => c.id)).toEqual(['attendance__reg_bea']);
    // Still stored: nothing deletes the old record.
    expect((await db.collection(COLLECTIONS.certificates).doc('reg_bea').get()).exists).toBe(true);
  });
});

describe('Email certificates', () => {
  beforeEach(async () => {
    await save({ templateId: 'attendance', kind: 'attendance', title: 'Certificate of Attendance', rule: 'door' });
    await issue('attendance');
    await save({ templateId: 'ce', kind: 'ce', title: 'Certificate of Continuing Education', rule: 'sessions', minSessions: '1', ceuOnly: 'on' });
    await issue('ce');
  });

  const press = (count: string, code = GOOD_CODE) => emailCertificatesAction({}, form({ confirmCount: count, passphrase: code }));
  const logRows = async () =>
    (await db.collection(COLLECTIONS.emailLog).where('template', '==', 'certificate-link').get()).docs.map((d) => d.data());
  const emailedAt = async () =>
    (await db.collection(COLLECTIONS.certificates).get()).docs.filter((d) => d.get('emailedAt')).map((d) => d.id).sort();

  it('refuses a wrong code or a wrong count and sends nothing', async () => {
    expect((await press('4', '000000')).error).toMatch(/confirmation code/);
    // Holders: Ada (two certificates), Bea, Cy, Dee.
    expect((await press('5')).error).toBe('Type 4 to confirm. That is how many people will be emailed.');
    expect(await logRows()).toEqual([]);
  });

  it('with no Resend key: one skipped row per holder, and nobody marked emailed', async () => {
    const r = await press('4');
    expect(r.error).toMatch(/Email is not switched on yet/);
    const rows = await logRows();
    expect(rows.map((x) => x.to).sort()).toEqual(['ada@example.com', 'bea@example.com', 'cy@example.com', 'dee@example.com']);
    expect(rows.every((x) => x.status === 'skipped' && x.actor === ACTOR)).toBe(true);
    expect(await emailedAt()).toEqual([]);
  });

  it('marks holders emailed when the send is accepted, and a second press finds nobody', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'kgc-cert-mail-'));
    process.env.EMAIL_CAPTURE_DIR = dir;
    try {
      const r = await press('4');
      expect(r).toMatchObject({ ok: true, message: 'Emailed 4 people.' });
      expect(readdirSync(dir).filter((f) => f.includes('certificate-link'))).toHaveLength(4);
      expect(await emailedAt()).toEqual(['attendance__reg_ada', 'attendance__reg_bea', 'ce__reg_ada', 'ce__reg_cy', 'ce__reg_dee']);
      expect((await press('0')).error).toMatch(/already been emailed/);

      // A certificate issued later puts its holder back in line, alone.
      await reg('reg_hal', { name: 'Hal', email: 'hal@example.com' });
      await checkIn('event-door', 'reg_hal');
      await issue('attendance');
      expect((await press('1')).message).toBe('Emailed 1 person.');
    } finally {
      delete process.env.EMAIL_CAPTURE_DIR;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
