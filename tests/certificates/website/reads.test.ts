/**
 * Certificates (T567) on the emulator, the website half: the reads behind
 * `/certificate/{token}`, the PDF route, and `/api/certificates` with the
 * real Firestore reads (only `verifyIdToken` is stubbed: the Auth emulator is
 * not running, and the route trusts nothing but the token's address).
 *
 * Run with: npm run test:certificates
 */
import { PDFDocument } from 'pdf-lib';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Firestore } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID, certificateCode } from '@kgc/shared';
import { db as webDb } from '@/lib/firestore';
import { certificateOf, certificatesFor, mintCertificateToken, registrationsForEmail } from '@/lib/certificates';
import { listMyCertificates } from '@/lib/certificates-api-core';
import { GET as pdfRoute } from '../../../apps/web/src/app/certificate/[token]/[id]/route';

let db: Firestore;

async function wipe(collection: string) {
  const snap = await db.collection(collection).get();
  await Promise.all(snap.docs.map((d) => db.recursiveDelete(d.ref)));
}

const certDoc = (id: string, rid: string, over: Record<string, unknown> = {}) =>
  db.collection(COLLECTIONS.certificates).doc(id).set({
    eventId: EVENT_ID,
    registrationId: rid,
    name: rid,
    email: `${rid}@example.com`,
    minutes: 105,
    sessionTitles: ['Keynote', 'Graph RAG'],
    statement: 'attended KGC 2027.',
    signatoryName: 'Chair',
    signatoryRole: '',
    issuedAt: new Date('2027-05-07T20:00:00Z'),
    issuedBy: 'owner@example.com',
    ...over,
  });

const deps = (email: string, verified = true) => ({
  verifyIdToken: async (t: string) => {
    if (t !== 'good-token') throw new Error('bad token');
    return { uid: 'u1', email, email_verified: verified };
  },
  registrationsForEmail,
  certificatesFor,
  mintToken: (rid: string) => mintCertificateToken(rid),
  origin: 'https://www.example.test',
});

const pdf = (token: string, id: string) =>
  pdfRoute(new Request('https://www.example.test/x') as never, { params: Promise.resolve({ token, id }) });

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('FIRESTORE_EMULATOR_HOST is not set. Use: npm run test:certificates');
  db = webDb() as unknown as Firestore;
});

beforeEach(async () => {
  await Promise.all([COLLECTIONS.registrations, COLLECTIONS.certificates, COLLECTIONS.auditLog].map(wipe));
  const reg = (id: string, email: string, over: Record<string, unknown> = {}) =>
    db.collection(COLLECTIONS.registrations).doc(id).set({
      eventId: EVENT_ID,
      email,
      emailHash: id,
      altEmails: [],
      status: 'active',
      qrSecret: `qr-${id}`,
      name: id,
      ...over,
    });
  await reg('reg_ada', 'ada@example.com', { altEmails: ['ada.assistant@example.com'] });
  await reg('reg_bob', 'bob@example.com');
  await reg('reg_old', 'ada@example.com', { eventId: 'kgc-2026' });

  await certDoc('attendance__reg_ada', 'reg_ada', {
    templateId: 'attendance',
    kind: 'attendance',
    title: 'Certificate of Attendance',
    certificateCode: certificateCode('attendance__reg_ada'),
  });
  await certDoc('ce__reg_ada', 'reg_ada', {
    templateId: 'ce',
    kind: 'ce',
    title: 'Certificate of Continuing Education',
    ceMinutes: 390,
    certificateCode: certificateCode('ce__reg_ada'),
  });
  await certDoc('attendance__reg_bob', 'reg_bob', { templateId: 'attendance', kind: 'attendance', title: 'Certificate of Attendance' });
  // A legacy one of Bob's, superseded by the template one above.
  await certDoc('reg_bob', 'reg_bob');
  // Another event's certificate for the same registration id.
  await certDoc('attendance__reg_ada_2026', 'reg_ada', { eventId: 'kgc-2026', templateId: 'attendance' });
});

describe('the token page data', () => {
  it("lists one person's certificates, attendance first, this event only", async () => {
    const rows = await certificatesFor('reg_ada');
    expect(rows.map((r) => [r.id, r.kind, r.certificateCode])).toEqual([
      ['attendance__reg_ada', 'attendance', certificateCode('attendance__reg_ada')],
      ['ce__reg_ada', 'ce', certificateCode('ce__reg_ada')],
    ]);
    expect(rows[1].ceMinutes).toBe(390);
  });

  it('hides a legacy certificate the attendance template replaced', async () => {
    expect((await certificatesFor('reg_bob')).map((r) => r.id)).toEqual(['attendance__reg_bob']);
  });

  it("refuses a certificate id that is somebody else's", async () => {
    expect(await certificateOf('reg_ada', 'attendance__reg_bob')).toBeNull();
    expect(await certificateOf('reg_ada', 'attendance__reg_ada_2026')).toBeNull();
    expect(await certificateOf('reg_ada', '../x')).toBeNull();
    expect((await certificateOf('reg_ada', 'ce__reg_ada'))?.title).toBe('Certificate of Continuing Education');
  });
});

describe('the PDF route', () => {
  it('serves the PDF for a certificate the token owns', async () => {
    const res = await pdf(mintCertificateToken('reg_ada'), 'ce__reg_ada');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toContain(`${certificateCode('ce__reg_ada')}.pdf`);
    const doc = await PDFDocument.load(new Uint8Array(await res.arrayBuffer()));
    expect(doc.getTitle()).toBe('Certificate of Continuing Education: reg_ada');
  });

  it("404s an id that is not the token's, a forged token and a garbage token", async () => {
    expect((await pdf(mintCertificateToken('reg_ada'), 'attendance__reg_bob')).status).toBe(404);
    const bobs = mintCertificateToken('reg_bob');
    const [body] = bobs.split('.');
    const forged = `${Buffer.from(JSON.stringify({ t: 'cert', rid: 'reg_ada', iat: Date.now() })).toString('base64url')}.${bobs.split('.')[1]}`;
    expect(body).not.toBe(forged.split('.')[0]);
    expect((await pdf(forged, 'ce__reg_ada')).status).toBe(404);
    expect((await pdf('nonsense', 'ce__reg_ada')).status).toBe(404);
  });
});

describe('POST /api/certificates', () => {
  it("finds the caller by the token's own address, folded to lower case", async () => {
    const r = await listMyCertificates(deps('Ada@Example.com'), 'good-token');
    expect(r.status).toBe(200);
    if (r.status !== 200) return;
    expect(r.body.certificates.map((c) => c.id)).toEqual(['attendance__reg_ada', 'ce__reg_ada']);
    // The download links work against the real route.
    const url = new URL(r.body.certificates[1].downloadUrl);
    const [, , token, id] = url.pathname.split('/');
    expect((await pdf(decodeURIComponent(token), decodeURIComponent(id))).status).toBe(200);
  });

  it('finds the registration through an alternative address', async () => {
    expect(await registrationsForEmail('ada.assistant@example.com')).toEqual([{ id: 'reg_ada', name: 'reg_ada' }]);
    const r = await listMyCertificates(deps('ada.assistant@example.com'), 'good-token');
    expect(r.status === 200 && r.body.certificates.length).toBe(2);
  });

  it("gives Bob his own and none of Ada's", async () => {
    const r = await listMyCertificates(deps('bob@example.com'), 'good-token');
    expect(r.status === 200 && r.body.certificates.map((c) => c.id)).toEqual(['attendance__reg_bob']);
  });

  it('answers an empty list for an address with no ticket, and 401 without a good token', async () => {
    expect(await listMyCertificates(deps('nobody@example.com'), 'good-token')).toEqual({
      status: 200,
      body: { certificates: [], pageUrl: null },
    });
    expect((await listMyCertificates(deps('ada@example.com'), 'stolen')).status).toBe(401);
    expect((await listMyCertificates(deps('ada@example.com', false), 'good-token')).status).toBe(401);
    expect((await listMyCertificates(deps('ada@example.com'), undefined)).status).toBe(401);
  });
});
