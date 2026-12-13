/**
 * Certificates (T567): `certificates` and `certificateTemplates` are
 * server-only. The dashboard writes them with the Admin SDK and the website
 * reads them for the PDF and `/api/certificates`; no client, attendee or
 * organizer, may read, list or write either. An attendee's own certificate is
 * included: the only way to it is the website, which checks the ID token.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  assertFails,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

let env: RulesTestEnvironment;

const A = 'attendeeA';
const B = 'attendeeB';
const ORG = 'organizerU';
const REG_A = 'reg_a';
const REG_B = 'reg_b';

const claims = (uid: string, roles = ['attendee']) => ({
  registered: true,
  roles,
  email: `${uid}@kgc.test`,
  email_verified: true,
});
const as = (uid: string) => env.authenticatedContext(uid, claims(uid)).firestore();
const asOrg = () => env.authenticatedContext(ORG, claims(ORG, ['attendee', 'organizer'])).firestore();
const asAnon = () => env.unauthenticatedContext().firestore();

const cert = (rid: string, uid: string) => ({
  eventId: 'kgc-2027',
  registrationId: rid,
  templateId: 'attendance',
  kind: 'attendance',
  title: 'Certificate of Attendance',
  certificateCode: 'KGC27-AAAA-BBBB',
  name: uid,
  email: `${uid}@kgc.test`,
  minutes: 60,
  sessionTitles: ['Keynote'],
  statement: 'attended.',
  signatoryName: 'Chair',
  signatoryRole: '',
  issuedBy: 'org@kgc.test',
});

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: process.env.GCLOUD_PROJECT || `demo-t567c-${process.pid}`,
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8') },
  });
});

afterAll(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, `certificates/attendance__${REG_A}`), cert(REG_A, A));
    await setDoc(doc(db, `certificates/attendance__${REG_B}`), cert(REG_B, B));
    // A legacy, registration-keyed certificate.
    const { templateId: _t, kind: _k, title: _ti, certificateCode: _c, ...legacy } = cert(REG_A, A);
    await setDoc(doc(db, `certificates/${REG_A}`), legacy);
    await setDoc(doc(db, 'certificateTemplates/attendance'), {
      eventId: 'kgc-2027',
      kind: 'attendance',
      title: 'Certificate of Attendance',
      statement: 'attended.',
      signatoryName: 'Chair',
      signatoryRole: '',
      rule: 'door',
    });
    // The registration that makes A the holder, so a rule keyed on it would be tempted.
    await setDoc(doc(db, `registrations/${REG_A}`), {
      eventId: 'kgc-2027',
      email: `${A}@kgc.test`,
      emailHash: 'x',
      altEmails: [],
      status: 'active',
      qrSecret: 's',
      claimedByUid: A,
    });
  });
});

describe('certificates are server-only', () => {
  it('a holder cannot read their own certificate, new or legacy', async () => {
    await assertFails(getDoc(doc(as(A), `certificates/attendance__${REG_A}`)));
    await assertFails(getDoc(doc(as(A), `certificates/${REG_A}`)));
  });

  it("an attendee cannot read another person's certificate", async () => {
    await assertFails(getDoc(doc(as(A), `certificates/attendance__${REG_B}`)));
  });

  it('nobody can list them, filtered to themselves or not', async () => {
    await assertFails(getDocs(collection(as(A), 'certificates')));
    await assertFails(getDocs(query(collection(as(A), 'certificates'), where('registrationId', '==', REG_A))));
    await assertFails(getDocs(query(collection(as(A), 'certificates'), where('email', '==', `${A}@kgc.test`))));
    await assertFails(getDocs(collection(asOrg(), 'certificates')));
    await assertFails(getDocs(collection(asAnon(), 'certificates')));
  });

  it('nobody can mint, edit or delete one, an organizer client included', async () => {
    await assertFails(setDoc(doc(as(A), `certificates/ce__${REG_A}`), { ...cert(REG_A, A), kind: 'ce', ceMinutes: 6000 }));
    await assertFails(updateDoc(doc(as(A), `certificates/attendance__${REG_A}`), { minutes: 6000 }));
    await assertFails(updateDoc(doc(as(A), `certificates/attendance__${REG_A}`), { emailedAt: new Date() }));
    await assertFails(deleteDoc(doc(as(B), `certificates/attendance__${REG_A}`)));
    await assertFails(setDoc(doc(asOrg(), `certificates/attendance__${REG_B}`), cert(REG_B, B)));
    await assertFails(setDoc(doc(asAnon(), `certificates/attendance__x`), cert('x', 'x')));
  });
});

describe('certificate templates are server-only', () => {
  it('no client can read or list them', async () => {
    await assertFails(getDoc(doc(as(A), 'certificateTemplates/attendance')));
    await assertFails(getDocs(collection(as(A), 'certificateTemplates')));
    await assertFails(getDoc(doc(asOrg(), 'certificateTemplates/attendance')));
    await assertFails(getDoc(doc(asAnon(), 'certificateTemplates/attendance')));
  });

  it('no client can change an issue rule or the CE restriction', async () => {
    await assertFails(updateDoc(doc(as(A), 'certificateTemplates/attendance'), { rule: 'survey' }));
    await assertFails(setDoc(doc(as(A), 'certificateTemplates/ce'), { kind: 'ce', requiresTierId: null }));
    await assertFails(updateDoc(doc(asOrg(), 'certificateTemplates/attendance'), { statement: 'x' }));
    await assertFails(deleteDoc(doc(asOrg(), 'certificateTemplates/attendance')));
  });
});
