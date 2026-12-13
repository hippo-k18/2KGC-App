/**
 * The dashboard's sponsor roll-up, banners and share link (T566), against the
 * Firestore emulator: `sponsorEvents` + passport stamps + leads + tracked
 * links → `sponsorStats/{id}`; only touched days are redone; the leaderboard
 * clash is refused inside the save; the share link is one per sponsor.
 *
 * Run with: npm run test:sponsor-roi (project sponsor-roi-organizer)
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  COLLECTIONS,
  EVENT_ID,
  REPORT_TOKEN,
  SUBCOLLECTIONS,
  eventKey,
  roiTotals,
  sponsorEventsDocId,
  type SponsorStatsDoc,
} from '@kgc/shared';
import { db } from '@/lib/firestore';
import { runSponsorRollup } from '@/lib/sponsor-stats';
import { SPONSOR_STATS_RUN_KEY } from '@/lib/sponsor-stats-core';
import { BannerRefused, listBanners, saveBanner, setBannerActive } from '@/lib/sponsor-banners';
import { createShareLink, deleteShareLink, getShareLink } from '@/lib/sponsor-report';

const ACTOR = 'organizer@example.com';
const D1 = '2027-05-05';
const D2 = '2027-05-06';
const T0 = new Date('2027-05-06T12:00:00Z');

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error('These tests write documents. Run them on the Firestore emulator.');
  }
});

async function wipe() {
  const store = db();
  for (const c of [
    COLLECTIONS.sponsors,
    COLLECTIONS.sponsorEvents,
    COLLECTIONS.sponsorStats,
    COLLECTIONS.sponsorBanners,
    COLLECTIONS.sponsorReportLinks,
    COLLECTIONS.passportStamps,
    COLLECTIONS.campaignLinks,
    COLLECTIONS.orders,
    COLLECTIONS.auditLog,
  ]) {
    await store.recursiveDelete(store.collection(c));
  }
  await store.collection(COLLECTIONS.settings).doc(SPONSOR_STATS_RUN_KEY).delete();
}

beforeEach(wipe);
afterAll(wipe);

const imp = (sponsorId: string, placement: 'home' | 'agenda', bannerId: string) =>
  eventKey({ sponsorId, placement, kind: 'impression', bannerId });
const tap = (sponsorId: string, placement: 'home' | 'agenda', bannerId: string) =>
  eventKey({ sponsorId, placement, kind: 'tap', bannerId });
const profile = (sponsorId: string) => eventKey({ sponsorId, placement: 'profile', kind: 'profile' });

async function events(day: string, who: string, counts: Record<string, number>, updatedAt: Date) {
  await db().collection(COLLECTIONS.sponsorEvents).doc(sponsorEventsDocId(day, who)).set({ day, who, counts, updatedAt });
}

async function stamp(uid: string, boothId: string, day: string, source: 'scan' | 'device' = 'scan') {
  await db()
    .collection(COLLECTIONS.passportStamps)
    .doc(`${uid}_${boothId}`)
    .set({ eventId: EVENT_ID, uid, boothId, boothName: boothId, source, day, createdAt: new Date() });
}

async function seed() {
  const s = db().collection(COLLECTIONS.sponsors);
  await s.doc('acme').set({ eventId: EVENT_ID, name: 'Acme', tier: 'gold' });
  await s.doc('beta').set({ eventId: EVENT_ID, name: 'Beta', tier: 'silver' });
  await s.doc('quiet').set({ eventId: EVENT_ID, name: 'Quiet', tier: 'silver' });

  await events(D1, 'u1', { [imp('acme', 'home', 'b1')]: 10, [tap('acme', 'home', 'b1')]: 2, [profile('acme')]: 1 }, T0);
  await events(D1, 'u2', { [imp('acme', 'home', 'b1')]: 5, [profile('beta')]: 3 }, T0);
  await events(D1, 'web', { [imp('acme', 'agenda', 'b2')]: 4 }, T0);
  await events(D2, 'u1', { [imp('acme', 'home', 'b1')]: 6, [tap('acme', 'home', 'b1')]: 1 }, T0);

  await stamp('u1', 'acme', D1);
  await stamp('u2', 'acme', D2);
  await stamp('u3', 'acme', D2, 'device');

  const leads = s.doc('acme').collection(SUBCOLLECTIONS.leads);
  await leads.doc('l1').set({ sponsorId: 'acme', rating: 'hot' });
  await leads.doc('l2').set({ sponsorId: 'acme', rating: 'warm' });
  await leads.doc('l3').set({ sponsorId: 'acme' });

  await db().collection(COLLECTIONS.campaignLinks).doc('acme-mail').set({ eventId: EVENT_ID, code: 'acme-mail', owner: 'ACME ', clicks: 4 });
  await db().collection(COLLECTIONS.orders).doc('o1').set({ eventId: EVENT_ID, campaignCode: 'acme-mail', status: 'paid', channel: 'checkout' });
  await db().collection(COLLECTIONS.orders).doc('o2').set({ eventId: EVENT_ID, campaignCode: 'acme-mail', status: 'paid', channel: 'demo' });
}

const stats = async (id: string) => {
  const snap = await db().collection(COLLECTIONS.sponsorStats).doc(id).get();
  return snap.exists ? (snap.data() as SponsorStatsDoc) : null;
};

describe('the roll-up', () => {
  it('adds up events, stamps, leads and links into sponsorStats', async () => {
    await seed();
    const run = await runSponsorRollup({ now: new Date('2027-05-06T12:15:00Z') });
    expect(run.ok).toBe(true);
    expect(run.full).toBe(true);
    expect(run.days).toEqual([D1, D2]);

    const acme = (await stats('acme'))!;
    expect(acme.days[D1].placements.home).toEqual({ impressions: 15, taps: 2, viewers: 2 });
    expect(acme.days[D1].placements.agenda).toEqual({ impressions: 4, taps: 0, viewers: 0 });
    expect(acme.days[D1].profileViews).toBe(1);
    expect(acme.days[D2].placements.home).toEqual({ impressions: 6, taps: 1, viewers: 1 });
    expect(acme.boothVisits).toBe(2);
    expect(acme.boothVisitsByDay).toEqual({ [D1]: 1, [D2]: 1 });
    expect(acme.leads).toEqual({ total: 3, hot: 1, warm: 1, cold: 0 });
    expect(acme.links).toEqual({ clicks: 4, orders: 1, count: 1 });
    expect(acme.rolledUpAt).toBe('2027-05-06T12:15:00.000Z');

    const t = roiTotals(acme);
    expect(t.impressions).toBe(25);
    expect(t.banners.b1).toEqual({ impressions: 21, taps: 3 });

    expect((await stats('beta'))!.days[D1].profileViews).toBe(3);
    // Nothing recorded at all: no document, so the report says "none recorded yet".
    expect(await stats('quiet')).toBeNull();
  });

  it('redoes only the days with new events, and replaces them whole', async () => {
    await seed();
    await runSponsorRollup({ now: new Date('2027-05-06T12:15:00Z') });

    // An old day's document changes without a new updatedAt: not touched.
    await events(D1, 'u1', { [imp('acme', 'home', 'b1')]: 50 }, T0);
    // A new person on day two, written after the first run.
    await events(D2, 'u9', { [imp('acme', 'agenda', 'b2')]: 3 }, new Date('2027-05-06T12:20:00Z'));
    // Day two's first person is gone (erased); the day must drop their numbers.
    await db().collection(COLLECTIONS.sponsorEvents).doc(sponsorEventsDocId(D2, 'u1')).delete();

    const run = await runSponsorRollup({ now: new Date('2027-05-06T12:30:00Z') });
    expect(run.full).toBe(false);
    expect(run.days).toEqual([D2]);

    const acme = (await stats('acme'))!;
    expect(acme.days[D1].placements.home!.impressions).toBe(15);
    expect(acme.days[D2].placements).toEqual({ agenda: { impressions: 3, taps: 0, viewers: 1 } });

    const full = await runSponsorRollup({ now: new Date('2027-05-06T12:45:00Z'), full: true });
    expect(full.full).toBe(true);
    expect((await stats('acme'))!.days[D1].placements.home!.impressions).toBe(55);
  });

  it('recounts booth visits only when the scanned total moves', async () => {
    await seed();
    await runSponsorRollup({ now: new Date('2027-05-06T12:15:00Z') });
    await stamp('u3', 'acme', D2); // the device stamp, now scanned
    await runSponsorRollup({ now: new Date('2027-05-06T12:30:00Z') });
    const acme = (await stats('acme'))!;
    expect(acme.boothVisits).toBe(3);
    expect(acme.boothVisitsByDay).toEqual({ [D1]: 1, [D2]: 2 });
  });

  it('does nothing while another run holds the lock', async () => {
    await seed();
    await db()
      .collection(COLLECTIONS.settings)
      .doc(SPONSOR_STATS_RUN_KEY)
      .set({ lockedUntil: new Date('2027-05-06T12:18:00Z') });
    const run = await runSponsorRollup({ now: new Date('2027-05-06T12:15:00Z') });
    expect(run).toMatchObject({ ok: false, busy: true });
    expect(await stats('acme')).toBeNull();
  });
});

describe('banners', () => {
  const base = { link: 'sponsor' as const, active: true, imageURL: 'https://x.test/a.png' };

  it('refuses a second sponsor on the leaderboard, with a clear sentence', async () => {
    await saveBanner(ACTOR, 'lb1', { ...base, sponsorId: 'beta', placements: ['leaderboard'] }, () => 'Beta');
    await expect(
      saveBanner(ACTOR, 'lb2', { ...base, sponsorId: 'acme', placements: ['leaderboard', 'home'] }, (id) => (id === 'beta' ? 'Beta' : 'Acme')),
    ).rejects.toThrow(BannerRefused);
    await expect(
      saveBanner(ACTOR, 'lb2', { ...base, sponsorId: 'acme', placements: ['leaderboard'] }, () => 'Beta'),
    ).rejects.toThrow(/Beta has it/);
    expect((await listBanners()).map((b) => b.id)).toEqual(['lb1']);

    // Not overlapping, it is allowed; resuming into an overlap is refused.
    await saveBanner(ACTOR, 'lb2', { ...base, sponsorId: 'acme', placements: ['leaderboard'], active: false });
    await expect(setBannerActive(ACTOR, 'lb2', true)).rejects.toThrow(BannerRefused);
  });

  it('clears optional fields on edit rather than keeping the old value', async () => {
    await saveBanner(ACTOR, 'b1', { ...base, sponsorId: 'acme', placements: ['home'], weight: 4, alt: 'Old', startsOn: D1 });
    await saveBanner(ACTOR, 'b1', { link: 'sponsor', active: true, sponsorId: 'acme', placements: ['home'] });
    const doc = (await db().collection(COLLECTIONS.sponsorBanners).doc('b1').get()).data()!;
    expect(doc.weight).toBeUndefined();
    expect(doc.alt).toBeUndefined();
    expect(doc.startsOn).toBeUndefined();
    expect(doc.imageURL).toBe(base.imageURL);
    const audit = await db().collection(COLLECTIONS.auditLog).where('targetId', '==', 'b1').get();
    expect(audit.docs.map((d) => d.get('action')).sort()).toEqual(['sponsorBanner.create', 'sponsorBanner.update']);
  });
});

describe('the share link', () => {
  it('is one per sponsor, a REPORT_TOKEN, and goes when turned off', async () => {
    const a = await createShareLink(ACTOR, 'acme', 'Acme');
    expect(REPORT_TOKEN.test(a.token)).toBe(true);
    expect(a.url.endsWith(`/sponsor-report/${a.token}`)).toBe(true);
    const b = await createShareLink(ACTOR, 'acme', 'Acme');
    expect(b.token).not.toBe(a.token);
    expect((await getShareLink('acme'))?.token).toBe(b.token);
    expect((await db().collection(COLLECTIONS.sponsorReportLinks).doc(a.token).get()).exists).toBe(false);
    const doc = (await db().collection(COLLECTIONS.sponsorReportLinks).doc(b.token).get()).data()!;
    expect(doc.sponsorId).toBe('acme');
    expect(doc.createdBy).toBe(ACTOR);

    expect(await deleteShareLink(ACTOR, 'acme', 'Acme')).toBe(true);
    expect(await getShareLink('acme')).toBeNull();
  });
});
