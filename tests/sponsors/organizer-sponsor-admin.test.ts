/**
 * The sponsor area's writes (T523), `apps/organizer/src/lib/sponsor-admin.ts`
 * and the exhibitor listing projection, against the Firestore and Storage
 * emulators.
 *
 * The role boundary (a sponsor manager opens only the Sponsor Center) is pinned
 * in `tests/programme/sponsor-manager-role.test.ts`. What is pinned here is
 * what those screens may write: sponsors, the two server-only sponsor
 * collections, `sessions.sponsorId` alone, and sponsor messages. Every write
 * leaves an audit row.
 *
 * Run with: npm run test:sponsors
 */
// The dashboard's own copy of the Admin SDK, which `db()` initialised (gotcha 8:
// the root copy is a different app registry).
import { getStorage as storageOf } from '../../apps/organizer/node_modules/firebase-admin/lib/storage/index.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * T551 switched sponsor self-onboarding off (`SPONSOR_SELF_ONBOARDING` in
 * `@kgc/shared`). These tests keep the dormant flow working for the day it is
 * switched back on, so they run with the flag on. The flag-off behaviour is
 * pinned in `onboarding-off.test.ts` and `organizer-onboarding-off.test.ts`.
 */
vi.mock('@kgc/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@kgc/shared')>()),
  SPONSOR_SELF_ONBOARDING: true,
}));

import {
  COLLECTIONS,
  EVENT_ID,
  inviteAccess,
  type SponsorContactsDoc,
  type SponsorDoc,
  type SponsorInviteDoc,
} from '@kgc/shared';
import { readSponsorToken } from '@kgc/scripts/src/lib/sponsor-token';
import { db } from '@/lib/firestore';
import {
  SponsorAdminError,
  approveInvite,
  createSponsorInvite,
  newInviteLink,
  postSponsorMessage,
  revokeInvite,
  saveSponsorContacts,
  setSessionSponsor,
  setSponsorArchived,
  setSponsorSessions,
} from '@/lib/sponsor-admin';
import { syncAllExhibitorListings, syncExhibitorListing } from '@/lib/exhibitor-listing';

const ACTOR = 'poyao@example.com';
const getStorage = () => {
  db();
  return storageOf();
};
const BUCKET = process.env.FIREBASE_STORAGE_BUCKET ?? 'demo-sponsors.appspot.com';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6]);

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error('These tests write documents. Run them with: npm run test:sponsors');
  }
});

const PROTECTED = [
  COLLECTIONS.sponsors,
  COLLECTIONS.sponsorInvites,
  COLLECTIONS.sponsorContacts,
  COLLECTIONS.sessions,
  COLLECTIONS.announcements,
  COLLECTIONS.auditLog,
  COLLECTIONS.exhibitors,
  COLLECTIONS.exhibitorListings,
  COLLECTIONS.booths,
];

async function wipe() {
  for (const c of PROTECTED) {
    const snap = await db().collection(c).get();
    await Promise.all(snap.docs.map((d) => d.ref.delete()));
  }
  try {
    await getStorage().bucket(BUCKET).deleteFiles({ force: true });
  } catch {
    // Empty bucket.
  }
}

async function audits(action: string) {
  const snap = await db().collection(COLLECTIONS.auditLog).where('action', '==', action).get();
  return snap.docs.map((d) => d.data());
}

async function seedSponsor(id: string, over: Partial<SponsorDoc> = {}) {
  await db()
    .collection(COLLECTIONS.sponsors)
    .doc(id)
    .set({ eventId: EVENT_ID, name: id.toUpperCase(), tier: 'gold', createdAt: new Date(), updatedAt: new Date(), ...over });
}

async function seedSession(id: string, over: Record<string, unknown> = {}) {
  await db()
    .collection(COLLECTIONS.sessions)
    .doc(id)
    .set({ eventId: EVENT_ID, title: `Talk ${id}`, status: 'published', startsAtLocal: '2027-05-05T10:00', roomId: 'r1', ...over });
}

const read = async <T>(c: string, id: string) => (await db().collection(c).doc(id).get()).data() as T | undefined;

beforeEach(wipe);
afterAll(wipe);

describe('onboarding invites', () => {
  it('makes a link for a new company with the tier the sponsor manager chose, and writes nothing public', async () => {
    const { inviteId, link, token } = await createSponsorInvite(ACTOR, { sponsorId: 'globex', companyName: 'Globex', tier: 'gold' });
    expect(link).toContain('/sponsor-onboarding/');
    expect(readSponsorToken(token)?.iid).toBe(inviteId);
    const inv = await read<SponsorInviteDoc>(COLLECTIONS.sponsorInvites, inviteId);
    expect(inv?.status).toBe('invited');
    expect(inv?.tier).toBe('gold');
    expect(await read(COLLECTIONS.sponsors, 'globex')).toBeUndefined();
    expect(await audits('sponsorInvite.create')).toHaveLength(1);
  });

  it('prefills an invite for an existing sponsor from what the app shows today', async () => {
    await seedSponsor('acme', { name: 'Acme', description: 'Graphs', boothLocation: 'A1' });
    await saveSponsorContacts(ACTOR, 'acme', [{ name: 'Ana', email: 'ana@acme.test' }]);
    const { inviteId } = await createSponsorInvite(ACTOR, { sponsorId: 'acme', companyName: 'Acme', tier: 'gold' });
    const inv = await read<SponsorInviteDoc>(COLLECTIONS.sponsorInvites, inviteId);
    expect(inv?.draft).toMatchObject({ name: 'Acme', description: 'Graphs', wantsBooth: true, staff: [{ name: 'Ana', email: 'ana@acme.test' }] });
  });

  it('a new link stops the older one', async () => {
    const t0 = Date.now() - 60_000;
    const { inviteId, token: oldToken } = await createSponsorInvite(ACTOR, { sponsorId: 'globex', companyName: 'Globex', tier: 'gold' }, t0);
    const { token } = await newInviteLink(ACTOR, inviteId);
    const inv = (await read<SponsorInviteDoc>(COLLECTIONS.sponsorInvites, inviteId))!;
    const old = readSponsorToken(oldToken)!;
    const fresh = readSponsorToken(token)!;
    expect(inviteAccess({ iat: old.iat, nowMs: Date.now(), eventId: EVENT_ID, invite: inv }).opens).toBe(false);
    expect(inviteAccess({ iat: fresh.iat, nowMs: Date.now(), eventId: EVENT_ID, invite: inv }).opens).toBe(true);
  });

  it('cannot approve a form the sponsor has not submitted, or one whose link was stopped', async () => {
    const { inviteId } = await createSponsorInvite(ACTOR, { sponsorId: 'globex', companyName: 'Globex', tier: 'gold' });
    await expect(approveInvite(ACTOR, inviteId)).rejects.toBeInstanceOf(SponsorAdminError);
    await revokeInvite(ACTOR, inviteId);
    await db().collection(COLLECTIONS.sponsorInvites).doc(inviteId).update({ status: 'revoked' });
    await expect(approveInvite(ACTOR, inviteId)).rejects.toThrow(/stopped/);
    expect(await read(COLLECTIONS.sponsors, 'globex')).toBeUndefined();
  });

  it('approval publishes the draft, copies the logo into the sponsor folder and keeps staff server-only', async () => {
    const { inviteId } = await createSponsorInvite(ACTOR, { sponsorId: 'globex', companyName: 'Globex', tier: 'platinum' });
    await getStorage().bucket(BUCKET).file(`sponsorInvites/${inviteId}/logo.png`).save(PNG, { contentType: 'image/png' });
    // What the website's store writes on Submit (tests/sponsors/onboarding-portal.test.ts covers that half).
    await db().collection(COLLECTIONS.sponsorInvites).doc(inviteId).update({
      status: 'submitted',
      submittedAt: new Date(),
      draft: {
        name: 'Globex Corp',
        description: 'Knowledge graphs',
        website: 'https://globex.example.com/',
        links: [{ label: 'LinkedIn', url: 'https://linkedin.com/company/globex' }],
        logoURL: `http://127.0.0.1/v0/b/${BUCKET}/o/sponsorInvites%2F${inviteId}%2Flogo.png?alt=media&token=x`,
        wantsBooth: true,
        boothNeeds: 'Power',
        staff: [{ name: 'Ana', email: 'ana@globex.test' }],
        sessionTitle: 'Graphs at scale',
        // A sponsor cannot pick a tier through the draft.
        tier: 'title-sponsor',
      },
    });

    const out = await approveInvite(ACTOR, inviteId);
    expect(out).toEqual({ sponsorId: 'globex', created: true });

    const s = (await read<SponsorDoc & Record<string, unknown>>(COLLECTIONS.sponsors, 'globex'))!;
    expect(s.name).toBe('Globex Corp');
    expect(s.tier).toBe('platinum');
    expect(s.exhibitor).toBe(true);
    expect(s.logoURL).toContain('sponsors%2Fglobex%2Flogo.png');
    // Staff never land on the attendee-readable document.
    expect(JSON.stringify(s)).not.toContain('ana@globex.test');
    const c = (await read<SponsorContactsDoc>(COLLECTIONS.sponsorContacts, 'globex'))!;
    expect(c.staff).toEqual([{ name: 'Ana', email: 'ana@globex.test' }]);
    expect(c.sessionTitle).toBe('Graphs at scale');
    const [files] = await getStorage().bucket(BUCKET).getFiles({ prefix: 'sponsors/globex/' });
    expect(files.map((f) => f.name)).toEqual(['sponsors/globex/logo.png']);

    expect((await read<SponsorInviteDoc>(COLLECTIONS.sponsorInvites, inviteId))?.status).toBe('approved');
    expect(await audits('sponsorInvite.approve')).toHaveLength(1);
    await expect(approveInvite(ACTOR, inviteId)).rejects.toThrow(/already approved/);
  });

  it('approval keeps a hidden sponsor hidden and keeps an exhibitor flag the sponsor manager set', async () => {
    await seedSponsor('acme', { hidden: true, exhibitor: false });
    const { inviteId } = await createSponsorInvite(ACTOR, { sponsorId: 'acme', companyName: 'Acme', tier: 'gold' });
    await db().collection(COLLECTIONS.sponsorInvites).doc(inviteId).update({
      status: 'submitted',
      draft: { name: 'Acme', wantsBooth: true, links: [], staff: [] },
    });
    await approveInvite(ACTOR, inviteId);
    const s = (await read<SponsorDoc>(COLLECTIONS.sponsors, 'acme'))!;
    expect(s.hidden).toBe(true);
    expect(s.exhibitor).toBe(false);
  });
});

describe('the sponsor manager touches only sponsor data', () => {
  it('linking sessions writes sponsorId and nothing else on a session', async () => {
    await seedSponsor('acme');
    await seedSession('s1');
    await seedSession('s2');
    const before = (await read<Record<string, unknown>>(COLLECTIONS.sessions, 's1'))!;
    await setSponsorSessions(ACTOR, 'acme', ['s1', 's2']);
    const after = (await read<Record<string, unknown>>(COLLECTIONS.sessions, 's1'))!;
    expect(after).toEqual({ ...before, sponsorId: 'acme' });

    await setSponsorSessions(ACTOR, 'acme', ['s2']);
    expect((await read<Record<string, unknown>>(COLLECTIONS.sessions, 's1'))!).toEqual(before);
    expect((await audits('sponsor.sessions')).length).toBe(2);
  });

  it('moving a session from another sponsor names the old sponsor in the audit row', async () => {
    await seedSponsor('acme');
    await seedSponsor('globex');
    await seedSession('s1', { sponsorId: 'globex' });
    await setSponsorSessions(ACTOR, 'acme', ['s1']);
    const [row] = await audits('sponsor.sessions');
    expect(row.before.movedFrom).toEqual({ s1: 'globex' });
  });

  it('refuses ids that would address another document', async () => {
    await seedSponsor('acme');
    await expect(setSponsorSessions(ACTOR, 'acme', ['../users/x'])).rejects.toBeInstanceOf(SponsorAdminError);
    await expect(setSponsorArchived(ACTOR, 'sessions/s1', true)).rejects.toBeInstanceOf(SponsorAdminError);
    await expect(saveSponsorContacts(ACTOR, '', [])).rejects.toBeInstanceOf(SponsorAdminError);
  });

  it('refuses a session on another event', async () => {
    await seedSponsor('acme');
    await seedSession('other', { eventId: 'kgc-2026' });
    await expect(setSponsorSessions(ACTOR, 'acme', ['other'])).rejects.toBeInstanceOf(SponsorAdminError);
    expect((await read<Record<string, unknown>>(COLLECTIONS.sessions, 'other'))!.sponsorId).toBeUndefined();
  });

  it('the Session Manager picker sets and clears one sponsor, audited', async () => {
    await seedSponsor('acme');
    await seedSession('s1');
    expect(await setSessionSponsor(ACTOR, 's1', 'acme')).toBe(true);
    expect(await setSessionSponsor(ACTOR, 's1', 'acme')).toBe(false);
    expect(await setSessionSponsor(ACTOR, 's1', null)).toBe(true);
    expect((await read<Record<string, unknown>>(COLLECTIONS.sessions, 's1'))!.sponsorId).toBeUndefined();
    await expect(setSessionSponsor(ACTOR, 's1', 'nobody')).rejects.toBeInstanceOf(SponsorAdminError);
    expect(await audits('session.sponsor')).toHaveLength(2);
  });

  it('archive and restore are audited and never delete the sponsor', async () => {
    await seedSponsor('acme');
    await setSponsorArchived(ACTOR, 'acme', true);
    expect((await read<SponsorDoc>(COLLECTIONS.sponsors, 'acme'))!.archivedAt).toBeTruthy();
    await setSponsorArchived(ACTOR, 'acme', false);
    expect((await read<SponsorDoc>(COLLECTIONS.sponsors, 'acme'))!.archivedAt).toBeUndefined();
    expect(await audits('sponsor.archive')).toHaveLength(1);
    expect(await audits('sponsor.restore')).toHaveLength(1);
  });

  it('a sponsor message is an announcement with sponsorId, never pushed, refused for an archived sponsor', async () => {
    await seedSponsor('acme');
    const id = await postSponsorMessage(ACTOR, 'acme', 'Demo at 2pm', 'Come to booth A1.');
    const a = (await read<Record<string, unknown>>(COLLECTIONS.announcements, id))!;
    expect(a).toMatchObject({ sponsorId: 'acme', push: false, eventId: EVENT_ID });
    await setSponsorArchived(ACTOR, 'acme', true);
    await expect(postSponsorMessage(ACTOR, 'acme', 'Hi there', 'Body text')).rejects.toBeInstanceOf(SponsorAdminError);
    expect(await audits('sponsor.message')).toHaveLength(1);
  });

  it('staff changes are audited by address, not by name', async () => {
    await seedSponsor('acme');
    await saveSponsorContacts(ACTOR, 'acme', [{ name: 'Ana Diaz', email: 'ana@acme.test' }]);
    expect((await saveSponsorContacts(ACTOR, 'acme', [{ name: 'Ana Diaz', email: 'ana@acme.test' }])).changed).toBe(false);
    const [row] = await audits('sponsor.contacts');
    expect(row.after).toEqual({ count: 1, emails: ['ana@acme.test'] });
  });
});

describe('exhibitor listings written by the dashboard (T521 finding)', () => {
  const logo = 'https://firebasestorage.googleapis.com/v0/b/x/o/exhibitors%2Fe1%2Flogo.png?alt=media&token=t';

  it('a confirmed exhibitor is published with its assigned booth, and nothing private', async () => {
    await db().collection(COLLECTIONS.exhibitors).doc('e1').set({
      eventId: EVENT_ID, name: 'Neo', status: 'confirmed', logoURL: logo, contactEmail: 'secret@neo.test',
      passesAllocated: 4, boothNumber: 'Z99',
    });
    await db().collection(COLLECTIONS.booths).doc('B2').set({ eventId: EVENT_ID, number: 'B2', status: 'assigned', exhibitorId: 'e1' });
    await db().collection(COLLECTIONS.booths).doc('A1').set({ eventId: EVENT_ID, number: 'A1', status: 'held', exhibitorId: 'e1' });
    expect(await syncExhibitorListing('e1')).toBe('published');
    const l = (await read<Record<string, unknown>>(COLLECTIONS.exhibitorListings, 'e1'))!;
    expect(l).toMatchObject({ exhibitorId: 'e1', name: 'Neo', boothNumber: 'B2', logoURL: logo });
    expect(JSON.stringify(l)).not.toMatch(/secret|passes|Z99|status/);
    expect(await syncExhibitorListing('e1')).toBe('unchanged');
  });

  it('a provisional or cancelled exhibitor has no listing at all', async () => {
    await db().collection(COLLECTIONS.exhibitors).doc('e1').set({ eventId: EVENT_ID, name: 'Neo', status: 'confirmed' });
    await syncExhibitorListing('e1');
    await db().collection(COLLECTIONS.exhibitors).doc('e1').update({ status: 'cancelled' });
    expect(await syncExhibitorListing('e1')).toBe('removed');
    expect(await read(COLLECTIONS.exhibitorListings, 'e1')).toBeUndefined();
  });

  it('Publish to the app catches up every exhibitor and drops orphans', async () => {
    await db().collection(COLLECTIONS.exhibitors).doc('e1').set({ eventId: EVENT_ID, name: 'Neo', status: 'confirmed' });
    await db().collection(COLLECTIONS.exhibitors).doc('e2').set({ eventId: EVENT_ID, name: 'Pending', status: 'provisional' });
    await db().collection(COLLECTIONS.exhibitorListings).doc('gone').set({ eventId: EVENT_ID, exhibitorId: 'gone', name: 'Gone' });
    expect(await syncAllExhibitorListings()).toEqual({ published: 1, removed: 1, unchanged: 1 });
  });
});
