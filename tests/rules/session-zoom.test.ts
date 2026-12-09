/**
 * Rules tests for `sessionZoom/{sessionId}` (T540): a Zoom session's meeting
 * number and passcode. No client reads it, lists it or writes it, whatever
 * ticket or role it holds. The www route hands the passcode to entitled
 * attendees one at a time; the rules' only job is to keep the document shut.
 *
 * Run with: npm run test:rules
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, setDoc, deleteDoc, type Firestore } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

const PROJECT_ID = `kgc-zoom-rules-test-${process.pid}`;
let env: RulesTestEnvironment;

const PEOPLE: Record<string, { email: string; registered: boolean; roles: string[] }> = {
  attendee: { email: 'all@kgc.test', registered: true, roles: ['attendee'] },
  organizer: { email: 'org@kgc.test', registered: true, roles: ['attendee', 'organizer'] },
  sponsorManager: { email: 'sm@kgc.test', registered: true, roles: ['attendee', 'sponsorManager'] },
  stranger: { email: 'x@kgc.test', registered: false, roles: [] },
};

const as = (uid: string) =>
  env
    .authenticatedContext(uid, { ...PEOPLE[uid], email_verified: true })
    .firestore() as unknown as Firestore;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8') },
  });
});

afterAll(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'sessions/keynote'), { eventId: 'kgc-2027', status: 'published', title: 'Keynote', streamState: 'live', streamProvider: 'zoom' });
    // Open to every ticket, so the stream document itself is readable: the
    // passcode must still not be.
    await setDoc(doc(db, 'sessions/keynote/watch/stream'), {
      eventId: 'kgc-2027', provider: 'zoom', state: 'live', watchUrl: 'https://zoom.us/j/85012345678',
      embedUrl: 'https://zoom.us/j/85012345678', embeddable: false, allowedTicketTypes: [],
    });
    await setDoc(doc(db, 'sessionZoom/keynote'), {
      eventId: 'kgc-2027', sessionId: 'keynote', meetingNumber: '85012345678', kind: 'meeting',
      passcode: 'a1B2c3', joinUrl: 'https://zoom.us/j/85012345678?pwd=Tok',
    });
    await setDoc(doc(db, 'users/attendee'), { eventId: 'kgc-2027' });
  });
});

describe('sessionZoom: the Zoom passcode is not readable by any client', () => {
  it('an attendee can read the stream document, which holds no passcode', async () => {
    await assertSucceeds(getDoc(doc(as('attendee'), 'sessions/keynote/watch/stream')));
  });

  for (const who of Object.keys(PEOPLE)) {
    it(`${who} cannot get the passcode document`, async () => {
      await assertFails(getDoc(doc(as(who), 'sessionZoom/keynote')));
    });
    it(`${who} cannot list the passcode documents`, async () => {
      await assertFails(getDocs(collection(as(who), 'sessionZoom')));
    });
    it(`${who} cannot write or delete one`, async () => {
      await assertFails(setDoc(doc(as(who), 'sessionZoom/keynote'), { passcode: 'mine' }));
      await assertFails(setDoc(doc(as(who), 'sessionZoom/new'), { passcode: 'mine' }));
      await assertFails(deleteDoc(doc(as(who), 'sessionZoom/keynote')));
    });
  }

  it('signed out, nothing', async () => {
    const anon = env.unauthenticatedContext().firestore() as unknown as Firestore;
    await assertFails(getDoc(doc(anon, 'sessionZoom/keynote')));
  });

  it('it is not reachable as a watch document either', async () => {
    await assertFails(getDoc(doc(as('attendee'), 'sessions/keynote/watch/zoom')));
  });
});
