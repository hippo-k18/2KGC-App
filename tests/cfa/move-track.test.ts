/**
 * The program chair's track move (T444), against a real Firestore emulator.
 *
 * `moveSubmissionTrack` is reached only by owners and the program chair, whose
 * scope check passes without reading anything, so the id check has to be in
 * the move itself. Without it `gB1/identity/author` addressed the author's
 * identity doc and wrote a track onto it (T445 finding 1).
 *
 * Run with: npm run test:cfa
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { COLLECTIONS, EVENT_ID, SUBCOLLECTIONS, SUBMISSION_IDENTITY_DOC } from '@kgc/shared';
import { db } from '@/lib/firestore';
import { moveSubmissionTrack } from '@/lib/submissions';

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error('FIRESTORE_EMULATOR_HOST is not set. Use: npm run test:cfa');
  }
});

const ACTOR = 'chair@kgc.test';

async function wipe() {
  await db().recursiveDelete(db().collection(COLLECTIONS.submissions));
  for (const name of [COLLECTIONS.tracks, COLLECTIONS.auditLog]) {
    const snap = await db().collection(name).get();
    await Promise.all(snap.docs.map((d) => d.ref.delete()));
  }
}

const identity = () =>
  db()
    .collection(COLLECTIONS.submissions)
    .doc('gB1')
    .collection(SUBCOLLECTIONS.identity)
    .doc(SUBMISSION_IDENTITY_DOC);

beforeEach(async () => {
  await wipe();
  await db().collection(COLLECTIONS.tracks).doc('tA').set({ eventId: EVENT_ID, name: 'Main track' });
  await db().collection(COLLECTIONS.tracks).doc('tB').set({ eventId: EVENT_ID, name: 'HCLS' });
  await db().collection(COLLECTIONS.submissions).doc('gB1').set({ callId: 'no-such-call', trackId: 'tB' });
  await identity().set({ email: 'author@kgc.test' });
});

describe('moveSubmissionTrack refuses an id that is not a plain document id', () => {
  const bad = [
    `gB1/${SUBCOLLECTIONS.identity}/${SUBMISSION_IDENTITY_DOC}`,
    'gB1/identity/author',
    '',
    ' gB1',
    'gB1/',
    '..',
    '%2e%2e',
    'gB1%2Fidentity%2Fauthor',
    '%67B1',
  ];

  for (const id of bad) {
    it(`refuses ${JSON.stringify(id)} and writes nothing`, async () => {
      const r = await moveSubmissionTrack({ id, trackId: 'tA', actor: ACTOR });
      expect(r.ok).toBe(false);
      expect((await identity().get()).data()).toEqual({ email: 'author@kgc.test' });
      expect((await db().collection(COLLECTIONS.submissions).doc('gB1').get()).get('trackId')).toBe('tB');
      expect((await db().collection(COLLECTIONS.auditLog).get()).size).toBe(0);
    });
  }

  it('refuses a track id with a slash in it', async () => {
    const r = await moveSubmissionTrack({ id: 'gB1', trackId: 'tA/x/y', actor: ACTOR });
    expect(r.ok).toBe(false);
    expect((await db().collection(COLLECTIONS.submissions).doc('gB1').get()).get('trackId')).toBe('tB');
    expect((await db().collection(COLLECTIONS.auditLog).get()).size).toBe(0);
  });

  it('still moves a plain id', async () => {
    const r = await moveSubmissionTrack({ id: 'gB1', trackId: 'tA', actor: ACTOR });
    expect(r.ok).toBe(true);
    expect((await db().collection(COLLECTIONS.submissions).doc('gB1').get()).get('trackId')).toBe('tA');
    expect((await identity().get()).data()).toEqual({ email: 'author@kgc.test' });
    expect((await db().collection(COLLECTIONS.auditLog).get()).size).toBe(1);
  });
});
