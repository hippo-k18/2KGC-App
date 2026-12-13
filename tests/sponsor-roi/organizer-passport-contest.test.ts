/**
 * T566: Passport Contest on the dashboard, against the Firestore emulator:
 * booth codes are unique and "New code" retires the old one; the draw picks
 * only finishers (scanned stamps, never carried-over ones) and is recorded.
 *
 *   npm run test:sponsor-roi
 */
import { beforeAll, describe, expect, it } from 'vitest';

import { COLLECTIONS, EVENT_ID, stampId } from '@kgc/shared';
import { db } from '@/lib/firestore';
import { issueBoothCode, issueMissingCodes, loadBoothCodes, loadContest, runPassportDraw } from '@/lib/passport-contest';

const RUN = Math.random().toString(36).slice(2, 8);

beforeAll(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Run with the Firestore emulator: npm run test:sponsor-roi');
  // Finishing means scanning every booth on the event, so this file needs the
  // whole booth list to itself: it clears what other files or runs left.
  for (const c of [COLLECTIONS.sponsors, COLLECTIONS.exhibitorListings, COLLECTIONS.boothCodes, COLLECTIONS.passportStamps, COLLECTIONS.passportDraws]) {
    const snap = await db().collection(c).get();
    await Promise.all(snap.docs.map((d) => d.ref.delete()));
  }
  await db().collection(COLLECTIONS.sponsors).doc(`pc-a-${RUN}`).set({ eventId: EVENT_ID, name: 'Alpha', tier: 'gold', boothLocation: '1', exhibitor: true });
  await db().collection(COLLECTIONS.sponsors).doc(`pc-b-${RUN}`).set({ eventId: EVENT_ID, name: 'Beta', tier: 'gold', boothLocation: '2', exhibitor: true });
  await db().collection(COLLECTIONS.sponsors).doc(`pc-logo-${RUN}`).set({ eventId: EVENT_ID, name: 'Logo only', tier: 'silver', exhibitor: false });
});

async function stamp(uid: string, boothId: string, source: 'scan' | 'device') {
  await db().collection(COLLECTIONS.passportStamps).doc(stampId(uid, boothId)).set({
    eventId: EVENT_ID, uid, boothId, boothName: boothId, source, day: '2027-05-04', createdAt: new Date(),
  });
}

describe('booth codes', () => {
  it('makes one code per booth in the contest, and only those', async () => {
    const made = await issueMissingCodes();
    expect(made).toBe(2);
    const codes = await loadBoothCodes();
    expect(codes.get(`pc-a-${RUN}`)).toMatch(/^[A-Z2-9]{8}$/);
    expect(codes.get(`pc-b-${RUN}`)).toMatch(/^[A-Z2-9]{8}$/);
    expect(codes.has(`pc-logo-${RUN}`)).toBe(false);
    expect(codes.get(`pc-a-${RUN}`)).not.toBe(codes.get(`pc-b-${RUN}`));
    expect(await issueMissingCodes()).toBe(0);
  });

  it('New code retires the old one', async () => {
    const before = (await loadBoothCodes()).get(`pc-a-${RUN}`)!;
    const { code, retired } = await issueBoothCode({ id: `pc-a-${RUN}`, name: 'Alpha', kind: 'sponsor' });
    expect(retired).toEqual([before]);
    expect((await db().collection(COLLECTIONS.boothCodes).doc(before).get()).exists).toBe(false);
    const doc = await db().collection(COLLECTIONS.boothCodes).doc(code).get();
    expect(doc.data()).toMatchObject({ boothId: `pc-a-${RUN}`, boothName: 'Alpha', kind: 'sponsor' });
  });

  it('retries on a collision rather than overwriting another booth', async () => {
    const taken = (await loadBoothCodes()).get(`pc-b-${RUN}`)!;
    const first = Array.from(taken, (ch) => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'.indexOf(ch));
    let call = 0;
    const bytes = () => (call++ === 0 ? first : [0, 1, 2, 3, 4, 5, 6, 7]);
    const { code } = await issueBoothCode({ id: `pc-a-${RUN}`, name: 'Alpha', kind: 'sponsor' }, db(), bytes);
    expect(code).toBe('ABCDEFGH');
    expect((await db().collection(COLLECTIONS.boothCodes).doc(taken).get()).data()?.boothId).toBe(`pc-b-${RUN}`);
  });
});

describe('the prize draw', () => {
  it('records nothing when nobody has finished', async () => {
    await stamp(`u-half-${RUN}`, `pc-a-${RUN}`, 'scan');
    expect(await runPassportDraw(1, 'org@example.com')).toBeNull();
  });

  it('picks only finishers, never someone completed by carried-over stamps, and records the draw', async () => {
    await db().collection(COLLECTIONS.users).doc(`u-done-${RUN}`).set({ name: 'Dana Done', email: 'dana@example.com' });
    await stamp(`u-done-${RUN}`, `pc-a-${RUN}`, 'scan');
    await stamp(`u-done-${RUN}`, `pc-b-${RUN}`, 'scan');
    await stamp(`u-dev-${RUN}`, `pc-a-${RUN}`, 'scan');
    await stamp(`u-dev-${RUN}`, `pc-b-${RUN}`, 'device');

    const out = await runPassportDraw(3, 'org@example.com');
    expect(out?.draw.finishers).toBe(1);
    expect(out?.draw.winners).toEqual([{ uid: `u-done-${RUN}`, name: 'Dana Done', email: 'dana@example.com' }]);
    const saved = await db().collection(COLLECTIONS.passportDraws).doc(out!.id).get();
    expect(saved.data()).toMatchObject({ eventId: EVENT_ID, by: 'org@example.com', finishers: 1 });

    const view = await loadContest();
    expect(view.totals).toMatchObject({ booths: 2, boothsWithCode: 2, entrants: 3, finishers: 1, scanned: 4, carried: 1 });
    expect(view.booths.find((b) => b.id === `pc-a-${RUN}`)?.visitors).toBe(3);
    expect(view.draws[0].id).toBe(out!.id);
    const dev = view.completion.find((r) => r.uid === `u-dev-${RUN}`);
    expect(dev).toMatchObject({ stamped: 1, of: 2, finished: false, carried: 1 });
  });
});
