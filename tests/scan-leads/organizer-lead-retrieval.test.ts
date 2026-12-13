/**
 * Lead retrieval on the dashboard (T563), against the Firestore and Auth
 * emulators: the staff list's `exhibitorStaff` claim sync, the qualifier
 * questions, the leads table and the per-sponsor CSV.
 *
 * Run with: npm run test:scan-leads
 */
// The dashboard's own copy of the Admin SDK, which `db()` initialised (gotcha 8).
import { getAuth } from '../../apps/organizer/node_modules/firebase-admin/lib/auth/index.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const access = vi.hoisted(() => ({ value: 'ok' as 'ok' | 'signed-out' | 'forbidden' }));
vi.mock('@/lib/auth', () => ({ exportAccess: async () => access.value }));

import { COLLECTIONS, EVENT_ID, LEAD_SETTINGS_DOC, SUBCOLLECTIONS, type SponsorContactsDoc } from '@kgc/shared';
import { db } from '@/lib/firestore';
import { SponsorAdminError, saveSponsorContacts, setSponsorArchived } from '@/lib/sponsor-admin';
import {
  getLeadSettings,
  listSponsorLeads,
  saveLeadSettings,
  sponsorLeadsExport,
  staffAppAccess,
} from '@/lib/sponsor-leads';
import { canExport } from '@/lib/team-core';
import { GET } from '@/app/export/sponsor-leads/route';

const ACTOR = 'poyao@example.com';
const auth = () => {
  db();
  return getAuth();
};

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
    throw new Error('These tests write documents and accounts. Run them with: npm run test:scan-leads');
  }
});

async function wipe() {
  const store = db();
  for (const c of [COLLECTIONS.sponsors, COLLECTIONS.sponsorContacts, COLLECTIONS.auditLog]) {
    await store.recursiveDelete(store.collection(c));
  }
  const project = process.env.GCLOUD_PROJECT ?? 'demo-scan-leads';
  await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/emulator/v1/projects/${project}/accounts`, {
    method: 'DELETE',
  });
}

beforeEach(wipe);
afterAll(wipe);

async function seedSponsor(id: string) {
  await db()
    .collection(COLLECTIONS.sponsors)
    .doc(id)
    .set({ eventId: EVENT_ID, name: id.toUpperCase(), tier: 'gold', createdAt: new Date(), updatedAt: new Date() });
}

async function account(email: string, claims: Record<string, unknown> | null) {
  const u = await auth().createUser({ email });
  if (claims) await auth().setCustomUserClaims(u.uid, claims);
  return u.uid;
}

const claimsOf = async (uid: string) => (await auth().getUser(uid)).customClaims ?? {};
const ATTENDEE = { registered: true, roles: ['attendee'], eventId: EVENT_ID };

async function audits(action: string) {
  const snap = await db().collection(COLLECTIONS.auditLog).where('action', '==', action).get();
  return snap.docs.map((d) => d.data());
}

async function seedLead(sponsorId: string, id: string, over: Record<string, unknown> = {}) {
  await db()
    .collection(COLLECTIONS.sponsors)
    .doc(sponsorId)
    .collection(SUBCOLLECTIONS.leads)
    .doc(id)
    .set({
      eventId: EVENT_ID,
      sponsorId,
      registrationId: id,
      source: 'app-scan',
      name: `Lead ${id}`,
      email: `${id}@people.test`,
      scannedBy: { uid: 'u1', name: 'Ana Diaz', email: 'ana@acme.test' },
      scannedAt: new Date('2027-05-05T14:30:00Z'),
      consent: { grantedAt: new Date('2027-05-05T14:30:00Z'), wording: 'ok', source: 'badge-scan-app' },
      ...over,
    });
}

describe('the staff list and the exhibitorStaff claim', () => {
  it('writes staffEmails lower-cased and sorted beside the list', async () => {
    await seedSponsor('acme');
    await saveSponsorContacts(ACTOR, 'acme', [
      { name: 'Sam Lee', email: 'Sam@Acme.test' },
      { name: 'Ana Diaz', email: 'ana@acme.test' },
    ]);
    const doc = (await db().collection(COLLECTIONS.sponsorContacts).doc('acme').get()).data() as SponsorContactsDoc;
    expect(doc.staffEmails).toEqual(['ana@acme.test', 'sam@acme.test']);
  });

  it('fills in staffEmails on a list saved before T563, with no audit row', async () => {
    await seedSponsor('acme');
    await db()
      .collection(COLLECTIONS.sponsorContacts)
      .doc('acme')
      .set({ eventId: EVENT_ID, sponsorId: 'acme', staff: [{ name: 'Ana', email: 'Ana@acme.test' }], updatedAt: new Date() });
    const res = await saveSponsorContacts(ACTOR, 'acme', [{ name: 'Ana', email: 'Ana@acme.test' }]);
    expect(res.changed).toBe(false);
    const doc = (await db().collection(COLLECTIONS.sponsorContacts).doc('acme').get()).data() as SponsorContactsDoc;
    expect(doc.staffEmails).toEqual(['ana@acme.test']);
    expect(await audits('sponsor.contacts')).toHaveLength(0);
  });

  it('grants the claim to a registered account, keeps its other claims, and removes it when they leave the list', async () => {
    await seedSponsor('acme');
    const uid = await account('ana@acme.test', { ...ATTENDEE, organizer: false });
    const added = await saveSponsorContacts(ACTOR, 'acme', [{ name: 'Ana Diaz', email: 'ANA@acme.test' }]);
    expect(added.claims).toMatchObject({ checked: 1, changed: 1, failed: 0, skipped: false });
    expect(await claimsOf(uid)).toEqual({ ...ATTENDEE, organizer: false, exhibitorStaff: ['acme'] });

    await saveSponsorContacts(ACTOR, 'acme', [{ name: 'Sam Lee', email: 'sam@acme.test' }]);
    expect(await claimsOf(uid)).toEqual({ ...ATTENDEE, organizer: false });
  });

  it('does not stamp an account that has not signed in to the app, and copes with no account at all', async () => {
    await seedSponsor('acme');
    const uid = await account('ana@acme.test', null);
    const res = await saveSponsorContacts(ACTOR, 'acme', [
      { name: 'Ana', email: 'ana@acme.test' },
      { name: 'Nobody', email: 'nobody@acme.test' },
    ]);
    expect(res.claims).toMatchObject({ checked: 2, changed: 0, failed: 0 });
    expect(await claimsOf(uid)).toEqual({});
    expect(await staffAppAccess('acme', ['ana@acme.test', 'nobody@acme.test'])).toEqual({
      'ana@acme.test': 'account',
      'nobody@acme.test': 'none',
    });
  });

  it('one person on two stands holds both; archive removes one and restore puts it back', async () => {
    await seedSponsor('acme');
    await seedSponsor('beta');
    const uid = await account('ana@acme.test', ATTENDEE);
    await saveSponsorContacts(ACTOR, 'acme', [{ name: 'Ana', email: 'ana@acme.test' }]);
    await saveSponsorContacts(ACTOR, 'beta', [{ name: 'Ana', email: 'ana@acme.test' }]);
    expect((await claimsOf(uid)).exhibitorStaff).toEqual(['acme', 'beta']);
    expect(await staffAppAccess('acme', ['ana@acme.test'])).toEqual({ 'ana@acme.test': 'scanning' });

    await setSponsorArchived(ACTOR, 'acme', true);
    expect((await claimsOf(uid)).exhibitorStaff).toEqual(['beta']);
    expect(await staffAppAccess('acme', ['ana@acme.test'])).toEqual({ 'ana@acme.test': 'account' });

    await setSponsorArchived(ACTOR, 'acme', false);
    expect((await claimsOf(uid)).exhibitorStaff).toEqual(['acme', 'beta']);
  });

  it('archiving the only stand removes the claim entirely', async () => {
    await seedSponsor('acme');
    const uid = await account('ana@acme.test', ATTENDEE);
    await saveSponsorContacts(ACTOR, 'acme', [{ name: 'Ana', email: 'ana@acme.test' }]);
    await setSponsorArchived(ACTOR, 'acme', true);
    expect(await claimsOf(uid)).toEqual(ATTENDEE);
  });
});

describe('qualifier questions', () => {
  it('normalises what it stores and audits the change', async () => {
    await seedSponsor('acme');
    const { changed, settings } = await saveLeadSettings(ACTOR, 'acme', {
      qualifiers: [
        { label: '', kind: 'text' },
        'junk',
        null,
        { label: 'Budget', kind: 'choice', options: ['only one'] },
        { id: 'q7', label: '  Use   case ', kind: 'text', options: ['ignored'] },
        { label: 'Timeline', kind: 'choice', options: ['Now', 'Now', 'Later', ''] },
      ],
      tags: ['Hot lead', 'hot LEAD', '', 42],
    });
    expect(changed).toBe(true);
    const expected = {
      qualifiers: [
        { id: 'q7', label: 'Use case', kind: 'text' },
        { id: 'q1', label: 'Timeline', kind: 'choice', options: ['Now', 'Later'] },
      ],
      tags: ['Hot lead'],
    };
    expect(settings).toEqual(expected);
    const stored = (
      await db()
        .collection(COLLECTIONS.sponsors)
        .doc('acme')
        .collection(SUBCOLLECTIONS.leadSettings)
        .doc(LEAD_SETTINGS_DOC)
        .get()
    ).data()!;
    expect(stored).toMatchObject({ ...expected, eventId: EVENT_ID, sponsorId: 'acme', updatedBy: ACTOR });
    expect(stored.updatedAt).toBeTruthy();
    expect(await getLeadSettings('acme')).toEqual(expected);
    expect(await audits('sponsor.leadSettings')).toHaveLength(1);

    expect((await saveLeadSettings(ACTOR, 'acme', expected)).changed).toBe(false);
    expect(await audits('sponsor.leadSettings')).toHaveLength(1);
  });

  it('refuses junk input wholesale, an unknown sponsor and a bad id', async () => {
    await seedSponsor('acme');
    const { settings } = await saveLeadSettings(ACTOR, 'acme', { qualifiers: 'drop table', tags: { a: 1 } });
    expect(settings).toEqual({ qualifiers: [], tags: [] });
    await expect(saveLeadSettings(ACTOR, 'ghost', { qualifiers: [], tags: [] })).rejects.toBeInstanceOf(SponsorAdminError);
    await expect(saveLeadSettings(ACTOR, '../acme', { qualifiers: [], tags: [] })).rejects.toBeInstanceOf(SponsorAdminError);
  });
});

describe('leads table and CSV', () => {
  async function seedTwoSponsors() {
    await seedSponsor('acme');
    await seedSponsor('beta');
    await saveLeadSettings(ACTOR, 'acme', {
      qualifiers: [
        { label: 'Timeline to buy', kind: 'choice', options: ['This quarter', 'This year'] },
        { label: 'Use case', kind: 'text' },
      ],
      tags: [],
    });
    await seedLead('acme', 'reg_a1', {
      company: 'Graphco',
      rating: 'hot',
      tags: ['Demo booked'],
      note: 'Wants pricing',
      answers: { q1: 'This quarter', q2: 'Fraud graphs' },
      scannedAt: new Date('2027-05-05T14:30:00Z'),
    });
    await seedLead('acme', 'reg_a2', { scannedAt: new Date('2027-05-05T16:00:00Z') });
    // The older attendee "request info" shape on the same path.
    await db()
      .collection(COLLECTIONS.sponsors)
      .doc('acme')
      .collection(SUBCOLLECTIONS.leads)
      .doc('old1')
      .set({ uid: 'u9', name: 'Old Style', email: 'old@people.test', message: 'Call me', createdAt: new Date('2027-05-04T10:00:00Z') });
    await seedLead('beta', 'reg_b1', { name: 'Beta Only', email: 'secret@beta.test', answers: { q1: 'beta answer' } });
  }

  it('lists every lead newest first, both shapes', async () => {
    await seedTwoSponsors();
    const rows = await listSponsorLeads('acme');
    expect(rows.map((r) => r.registrationId)).toEqual(['reg_a2', 'reg_a1', 'old1']);
    expect(rows[2]).toMatchObject({ name: 'Old Style', note: 'Call me' });
  });

  it('the CSV has a column per question with the answers, in the event time zone', async () => {
    await seedTwoSponsors();
    const { csv, rows } = await sponsorLeadsExport('acme', 'America/New_York');
    expect(rows).toBe(3);
    const [header, ...lines] = csv.trim().split(/\r?\n/);
    expect(header).toBe(
      'Name,Company,Job title,Email,Scanned (America/New_York),Rating,Tags,Timeline to buy,Use case,Note,Scanned by',
    );
    expect(lines.find((l) => l.startsWith('Lead reg_a1'))).toBe(
      'Lead reg_a1,Graphco,,reg_a1@people.test,2027-05-05 10:30,Hot,Demo booked,This quarter,Fraud graphs,Wants pricing,Ana Diaz',
    );
  });

  it("sponsor A's list and file never carry sponsor B's leads", async () => {
    await seedTwoSponsors();
    const a = await listSponsorLeads('acme');
    expect(a.some((r) => r.email === 'secret@beta.test')).toBe(false);
    const { csv } = await sponsorLeadsExport('acme', 'UTC');
    expect(csv).not.toContain('secret@beta.test');
    expect(csv).not.toContain('beta answer');
    const b = await listSponsorLeads('beta');
    expect(b.map((r) => r.email)).toEqual(['secret@beta.test']);
  });

  it('the download route checks access, names one sponsor, and sends only theirs', async () => {
    await seedTwoSponsors();
    const req = (q: string) => ({ nextUrl: new URL(`http://localhost:3100/export/sponsor-leads${q}`) }) as never;

    access.value = 'signed-out';
    expect((await GET(req('?sponsor=acme'))).status).toBe(401);
    access.value = 'forbidden';
    expect((await GET(req('?sponsor=acme'))).status).toBe(403);
    access.value = 'ok';
    expect((await GET(req(''))).status).toBe(404);
    expect((await GET(req('?sponsor=ghost'))).status).toBe(404);

    const res = await GET(req('?sponsor=acme'));
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toContain('no-store');
    expect(res.headers.get('Content-Disposition')).toMatch(/kgc-leads-acme-\d{4}-\d{2}-\d{2}\.csv/);
    const body = await res.text();
    expect(body).toContain('Timeline to buy');
    expect(body).toContain('Lead reg_a1');
    expect(body).not.toContain('secret@beta.test');
  });

  it('the file belongs to the roles that open Sponsor Manager', () => {
    expect(canExport(['sponsorManager'], 'sponsor-leads')).toBe(true);
    expect(canExport(['sponsors'], 'sponsor-leads')).toBe(true);
    expect(canExport(['owner'], 'sponsor-leads')).toBe(true);
    for (const role of ['agenda', 'finance', 'checkin', 'reviews', 'learn'] as const) {
      expect(canExport([role], 'sponsor-leads'), role).toBe(false);
    }
  });
});
