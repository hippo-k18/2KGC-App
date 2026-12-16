/**
 * T566: the website's sponsor report loader, the registration banner and the
 * `/b/{bannerId}` tap route, against the Firestore emulator with the real
 * Admin SDK. Own ids per run rather than clearing the emulator.
 *
 *   npm run test:sponsor-roi
 */
import { beforeAll, describe, expect, it } from 'vitest';

import { COLLECTIONS, EVENT_ID, WEB_EVENTS_WHO, eventDay, eventKey, sponsorEventsDocId } from '@kgc/shared';
import { GET as tapRoute } from '@/app/b/[bannerId]/route';
import { db } from '@/lib/firestore';
import { TAP_COUNT_PER_IP, countWebEvent, registrationBanner, resolveTap } from '@/lib/sponsor-banner-web';
import { loadSponsorReport } from '@/lib/sponsor-report';

const RUN = Math.random().toString(36).slice(2, 8);
const token = (tag: string) => `${tag}-${RUN}`.padEnd(40, 'x');

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Run with the Firestore emulator: npm run test:sponsor-roi');
});

async function sponsor(id: string, over: Record<string, unknown> = {}) {
  await db().collection(COLLECTIONS.sponsors).doc(id).set({ eventId: EVENT_ID, name: `Sponsor ${id}`, tier: 'gold', ...over });
}

async function webCount(day: string, key: string): Promise<number> {
  const snap = await db().collection(COLLECTIONS.sponsorEvents).doc(sponsorEventsDocId(day, WEB_EVENTS_WHO)).get();
  return (snap.data()?.counts?.[key] as number | undefined) ?? 0;
}

describe('loadSponsorReport', () => {
  it('reads the sponsor and its stats for a valid token', async () => {
    const id = `rep-${RUN}`;
    await sponsor(id, { boothLocation: '12', logoURL: 'https://firebasestorage.googleapis.com/x.png' });
    await db().collection(COLLECTIONS.sponsorReportLinks).doc(token('ok')).set({ sponsorId: id, createdAt: new Date() });
    await db().collection(COLLECTIONS.sponsorStats).doc(id).set({ sponsorId: id, boothVisits: 7, rolledUpAt: '2027-05-04T13:00:00Z', days: {} });
    const r = await loadSponsorReport(token('ok'));
    expect(r?.sponsor).toMatchObject({ id, name: `Sponsor ${id}`, tier: 'Gold', booth: '12' });
    expect(r?.stats?.boothVisits).toBe(7);
  });

  it('is null for an unknown, malformed or revoked token', async () => {
    expect(await loadSponsorReport(token('nobody'))).toBeNull();
    expect(await loadSponsorReport('short')).toBeNull();
    expect(await loadSponsorReport('../../sponsors/x'.padEnd(40, 'x'))).toBeNull();

    const id = `rev-${RUN}`;
    await sponsor(id);
    const ref = db().collection(COLLECTIONS.sponsorReportLinks).doc(token('rev'));
    await ref.set({ sponsorId: id, createdAt: new Date() });
    expect(await loadSponsorReport(token('rev'))).not.toBeNull();
    await ref.delete();
    expect(await loadSponsorReport(token('rev'))).toBeNull();
  });

  it('shows a sponsor with no stats yet as such', async () => {
    const id = `new-${RUN}`;
    await sponsor(id);
    await db().collection(COLLECTIONS.sponsorReportLinks).doc(token('new')).set({ sponsorId: id, createdAt: new Date() });
    const r = await loadSponsorReport(token('new'));
    expect(r?.stats).toBeNull();
  });
});

describe('the registration banner and the tap route', () => {
  const day = eventDay(new Date());

  it('picks only a live registration banner of a listed sponsor', async () => {
    const s = `ban-${RUN}`;
    await sponsor(s);
    await sponsor(`hid-${RUN}`, { hidden: true });
    await db().collection(COLLECTIONS.sponsorBanners).doc(`b-hid-${RUN}`).set({
      eventId: EVENT_ID, sponsorId: `hid-${RUN}`, imageURL: 'https://x/h.png', link: 'sponsor', placements: ['registration'], active: true,
    });
    await db().collection(COLLECTIONS.sponsorBanners).doc(`b-${RUN}`).set({
      eventId: EVENT_ID, sponsorId: s, imageURL: 'https://x/a.png', link: 'url', url: 'https://acme.example/kgc',
      placements: ['registration'], active: true,
    });
    // Other runs may have left banners; try a spread of draws and expect ours to come up, the hidden one never.
    const seen = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const b = await registrationBanner(new Date(), i / 20);
      if (b) seen.add(b.id);
    }
    expect(seen.has(`b-${RUN}`)).toBe(true);
    expect(seen.has(`b-hid-${RUN}`)).toBe(false);
  });

  it('counts a tap and sends the visitor only to the stored https link', async () => {
    const key = eventKey({ sponsorId: `ban-${RUN}`, placement: 'registration', kind: 'tap', bannerId: `b-${RUN}` });
    const before = await webCount(day, key);
    const res = await tapRoute(new Request(`http://localhost/b/b-${RUN}?to=https://evil.example`), {
      params: Promise.resolve({ bannerId: `b-${RUN}` }),
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('https://acme.example/kgc');
    expect(await webCount(day, key)).toBe(before + 1);
  });

  it('stops counting taps from one IP past its cap, but still sends the visitor on (T595)', async () => {
    const key = eventKey({ sponsorId: `ban-${RUN}`, placement: 'registration', kind: 'tap', bannerId: `b-${RUN}` });
    const before = await webCount(day, key);
    const ip = `198.51.100.${Math.floor(Math.random() * 200) + 1}-${RUN}`;
    const tap = (from: string) =>
      tapRoute(new Request(`http://localhost/b/b-${RUN}`, { headers: { 'x-forwarded-for': from } }), {
        params: Promise.resolve({ bannerId: `b-${RUN}` }),
      });
    for (let i = 0; i < TAP_COUNT_PER_IP[0].max + 5; i++) {
      const res = await tap(ip);
      expect(res.headers.get('location')).toBe('https://acme.example/kgc');
    }
    expect(await webCount(day, key)).toBe(before + TAP_COUNT_PER_IP[0].max);
    // Another IP still counts.
    await tap(`203.0.113.7-${RUN}`);
    expect(await webCount(day, key)).toBe(before + TAP_COUNT_PER_IP[0].max + 1);
  });

  it('sends unknown banners, bad ids and non-https links home', async () => {
    expect(await resolveTap(`nope-${RUN}`)).toBe('/');
    expect(await resolveTap('../x')).toBe('/');
    await db().collection(COLLECTIONS.sponsorBanners).doc(`b-http-${RUN}`).set({
      eventId: EVENT_ID, sponsorId: `ban-${RUN}`, imageURL: 'https://x/a.png', link: 'url', url: 'http://plain.example',
      placements: ['registration'], active: true,
    });
    expect(await resolveTap(`b-http-${RUN}`)).toBe('/');
    // A sponsor-linked banner goes to the sponsor's https website.
    await sponsor(`web-${RUN}`, { website: 'https://sponsor.example' });
    await db().collection(COLLECTIONS.sponsorBanners).doc(`b-web-${RUN}`).set({
      eventId: EVENT_ID, sponsorId: `web-${RUN}`, imageURL: 'https://x/a.png', link: 'sponsor', placements: ['registration'], active: true,
    });
    expect(await resolveTap(`b-web-${RUN}`)).toBe('https://sponsor.example/');
  });

  it('counts impressions transactionally, without losing concurrent ones', async () => {
    const b = { id: `b-imp-${RUN}`, sponsorId: `ban-${RUN}` };
    const key = eventKey({ sponsorId: b.sponsorId, placement: 'registration', kind: 'impression', bannerId: b.id });
    await Promise.all(Array.from({ length: 5 }, () => countWebEvent(b, 'impression')));
    expect(await webCount(day, key)).toBe(5);
  });
});
