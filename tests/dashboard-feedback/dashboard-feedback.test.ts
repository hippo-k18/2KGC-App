/**
 * Tools › Moderator Tools › App Feedback (T481), against the Firestore and
 * Storage emulators: the list and its counts, the sender names, Mark done and
 * Reopen through the real server action, the image read (and its refusal when
 * a document names some other object), and the page rendered to HTML.
 *
 * Run with: npm run test:dashboard-feedback
 */
import { createRequire } from 'node:module';
import path from 'node:path';

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth', () => ({
  requireOrganizer: async () => 'owner@kgc.test',
  currentAccess: async () => ({ email: 'owner@kgc.test', roles: ['owner'] }),
}));
vi.mock('../../apps/organizer/node_modules/next/cache.js', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock('../../apps/organizer/node_modules/next/navigation.js', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

import { COLLECTIONS, EVENT_ID, feedbackImagePath, type FeedbackDoc } from '@kgc/shared';
import { db } from '@/lib/firestore';
import { storageBucketName } from '@/lib/uploads';
import { listFeedback, newFeedbackCount, readFeedbackImage, setFeedbackStatus } from '@/lib/app-feedback';
import { APP_FEEDBACK_PATH, UNKNOWN_SENDER, imageHref } from '@/lib/app-feedback-core';
import { setFeedbackStatusAction } from '@/app/(dash)/tools/moderator-tools/app-feedback/actions';

const organizerRequire = createRequire(path.resolve(import.meta.dirname, '../../apps/organizer/package.json'));
const sharp = organizerRequire('sharp') as typeof import('sharp');
// The dashboard's own firebase-admin, whose default app `db()` initialises (AGENTS.md gotcha 8).
const { getStorage } = organizerRequire('firebase-admin/storage') as typeof import('firebase-admin/storage');
const { Timestamp } = organizerRequire('firebase-admin/firestore') as typeof import('firebase-admin/firestore');

const bucket = () => (db(), getStorage().bucket(storageBucketName()));

const IDS = {
  ios: 'IosFeedback000000001',
  android: 'AndroidFeedback00002',
  done: 'DoneFeedback00000003',
  stranger: 'StrangerFeedback0004',
} as const;

let png: Buffer;

function doc(id: string, uid: string, over: Partial<FeedbackDoc> = {}, minutesAgo = 0): FeedbackDoc {
  return {
    eventId: EVENT_ID,
    uid,
    comment: 'The agenda filter button is cut off.',
    screen: '/agenda',
    deviceModel: 'iPhone 17 Pro',
    os: 'ios',
    osVersion: '27.0',
    appVersion: '1.0.0',
    buildNumber: '3',
    imagePath: feedbackImagePath(uid, id),
    status: 'new',
    createdAt: Timestamp.fromMillis(Date.UTC(2026, 11, 3, 12, 0) - minutesAgo * 60_000) as never,
    ...over,
  };
}

async function wipe(collection: string) {
  const snap = await db().collection(collection).get();
  await Promise.all(snap.docs.map((d) => d.ref.delete()));
}

beforeAll(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_STORAGE_EMULATOR_HOST) {
    throw new Error('The emulators are not running. Use: npm run test:dashboard-feedback');
  }
  png = await sharp({ create: { width: 30, height: 60, channels: 3, background: '#336699' } }).png().toBuffer();
});

beforeEach(async () => {
  await Promise.all([COLLECTIONS.feedback, COLLECTIONS.users, COLLECTIONS.directory, COLLECTIONS.auditLog].map(wipe));
  await bucket().deleteFiles({ prefix: 'feedback/' }).catch(() => {});

  const fb = db().collection(COLLECTIONS.feedback);
  await Promise.all([
    fb.doc(IDS.ios).set(doc(IDS.ios, 'uid_ada', {}, 0)),
    fb.doc(IDS.android).set(
      doc(IDS.android, 'uid_ben', { os: 'android', deviceModel: 'Pixel 9', osVersion: '15', comment: 'Map is blank.', screen: '/home' }, 10),
    ),
    fb.doc(IDS.done).set(doc(IDS.done, 'uid_ada', { status: 'done', comment: 'Fixed already.' }, 20)),
    fb.doc(IDS.stranger).set(doc(IDS.stranger, 'uid_gone', { comment: '' }, 30)),
  ]);
  await db().collection(COLLECTIONS.users).doc('uid_ada').set({ name: 'Ada Nakamura' });
  // Ben has no profile, only a directory entry.
  await db().collection(COLLECTIONS.directory).doc('uid_ben').set({ name: 'Ben Okafor' });
  await Promise.all(
    [
      ['uid_ada', IDS.ios],
      ['uid_ben', IDS.android],
      ['uid_ada', IDS.done],
    ].map(([uid, id]) => bucket().file(feedbackImagePath(uid, id)).save(png, { contentType: 'image/png', resumable: false })),
  );
});

describe('the list', () => {
  it('is newest first, with counts, filters and sender names', async () => {
    const all = await listFeedback();
    expect(all.rows.map((r) => r.id)).toEqual([IDS.ios, IDS.android, IDS.done, IDS.stranger]);
    expect(all.counts).toEqual({ new: 3, done: 1 });
    expect(all.rows.map((r) => r.sender)).toEqual(['Ada Nakamura', 'Ben Okafor', 'Ada Nakamura', UNKNOWN_SENDER]);
    expect(all.rows[0].device).toBe('iPhone 17 Pro, iOS 27.0');
    expect(all.rows[1].device).toBe('Pixel 9, Android 15');
    expect(all.rows[0].version).toBe('1.0.0 (3)');

    const fresh = await listFeedback('new');
    expect(fresh.rows.map((r) => r.id)).toEqual([IDS.ios, IDS.android, IDS.stranger]);
    expect(fresh.counts).toEqual({ new: 3, done: 1 });
    expect((await listFeedback('done')).rows.map((r) => r.id)).toEqual([IDS.done]);
    expect(await newFeedbackCount()).toBe(3);
  });
});

describe('Mark done and Reopen', () => {
  const form = (fields: Record<string, string>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    return fd;
  };

  it('round trips new -> done -> new through the action, with an audit entry each time', async () => {
    await expect(setFeedbackStatusAction(form({ id: IDS.ios, status: 'done', filter: 'new', page: '1' }))).rejects.toThrow(
      `REDIRECT ${APP_FEEDBACK_PATH}?status=new`,
    );
    let d = (await db().collection(COLLECTIONS.feedback).doc(IDS.ios).get()).data()!;
    expect(d.status).toBe('done');
    expect(d.updatedBy).toBe('owner@kgc.test');
    expect(d.updatedAt).toBeDefined();
    expect(await newFeedbackCount()).toBe(2);

    await expect(setFeedbackStatusAction(form({ id: IDS.ios, status: 'new', filter: '', page: '2' }))).rejects.toThrow(
      `REDIRECT ${APP_FEEDBACK_PATH}?page=2`,
    );
    d = (await db().collection(COLLECTIONS.feedback).doc(IDS.ios).get()).data()!;
    expect(d.status).toBe('new');

    const audit = (await db().collection(COLLECTIONS.auditLog).get()).docs.map((x) => x.data());
    expect(audit.map((a) => [a.action, a.targetPath, a.before.status, a.after.status]).sort()).toEqual([
      ['feedback.setStatus', `feedback/${IDS.ios}`, 'done', 'new'],
      ['feedback.setStatus', `feedback/${IDS.ios}`, 'new', 'done'],
    ]);
  });

  it('refuses a bad id or status and writes nothing', async () => {
    await expect(setFeedbackStatusAction(form({ id: 'nope', status: 'done' }))).rejects.toThrow(`REDIRECT ${APP_FEEDBACK_PATH}`);
    await expect(setFeedbackStatusAction(form({ id: IDS.ios, status: 'deleted', filter: 'done' }))).rejects.toThrow(
      `REDIRECT ${APP_FEEDBACK_PATH}?status=done`,
    );
    expect((await db().collection(COLLECTIONS.feedback).doc(IDS.ios).get()).data()!.status).toBe('new');
    expect((await db().collection(COLLECTIONS.auditLog).get()).size).toBe(0);
  });

  it('says so when the report no longer exists', async () => {
    expect(await setFeedbackStatus('MissingFeedback00009', 'done', 'owner@kgc.test')).toBe(false);
    await expect(setFeedbackStatusAction(form({ id: 'MissingFeedback00009', status: 'done' }))).rejects.toThrow(
      `REDIRECT ${APP_FEEDBACK_PATH}?error=status`,
    );
  });
});

describe('the image', () => {
  it('reads the stored PNG', async () => {
    const bytes = await readFeedbackImage(IDS.ios);
    expect(bytes && Buffer.compare(bytes, png)).toBe(0);
  });

  it('returns null when the object is missing', async () => {
    expect(await readFeedbackImage(IDS.stranger)).toBeNull();
  });

  it('refuses a document whose imagePath names another object', async () => {
    // Another sender's real image: the path is not this document's own.
    await db().collection(COLLECTIONS.feedback).doc(IDS.android).update({ imagePath: feedbackImagePath('uid_ada', IDS.ios) });
    expect(await readFeedbackImage(IDS.android)).toBeNull();
    await db().collection(COLLECTIONS.feedback).doc(IDS.android).update({ imagePath: 'change-requests/x/shot-1.png' });
    expect(await readFeedbackImage(IDS.android)).toBeNull();
  });

  it('is served by the route as a sandboxed PNG, and refused when tampered', async () => {
    const { GET } = await import('@/app/(dash)/tools/moderator-tools/app-feedback/[id]/image/route');
    const res = await GET({} as never, { params: Promise.resolve({ id: IDS.ios }) });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('content-security-policy')).toContain('sandbox');
    expect(Buffer.from(await res.arrayBuffer()).equals(png)).toBe(true);

    await db().collection(COLLECTIONS.feedback).doc(IDS.ios).update({ imagePath: feedbackImagePath('uid_ben', IDS.android) });
    expect((await GET({} as never, { params: Promise.resolve({ id: IDS.ios }) })).status).toBe(404);
    expect((await GET({} as never, { params: Promise.resolve({ id: '../../etc' }) })).status).toBe(404);
  });
});

describe('the page', () => {
  it('renders thumbnails, comments, devices, versions and the tabs', async () => {
    const { renderToStaticMarkup } = await import('../../apps/organizer/node_modules/react-dom/server.js');
    const { default: AppFeedbackPage } = await import('@/app/(dash)/tools/moderator-tools/app-feedback/page');

    const html = renderToStaticMarkup(await AppFeedbackPage({ searchParams: Promise.resolve({}) }));
    for (const id of [IDS.ios, IDS.android, IDS.done, IDS.stranger]) expect(html).toContain(`src="${imageHref(id)}"`);
    expect(html).toContain('The agenda filter button is cut off.');
    expect(html).toContain('Map is blank.');
    expect(html).toContain('/agenda');
    expect(html).toContain('iPhone 17 Pro, iOS 27.0');
    expect(html).toContain('Pixel 9, Android 15');
    expect(html).toContain('App 1.0.0 (3)');
    expect(html).toContain('Ada Nakamura');
    expect(html).toContain('Ben Okafor');
    expect(html).toContain(UNKNOWN_SENDER);
    expect(html).toContain('All (4)');
    expect(html).toContain('New (3)');
    expect(html).toContain('Done (1)');
    expect(html).toContain('Mark done');
    expect(html).toContain('Reopen');

    const done = renderToStaticMarkup(await AppFeedbackPage({ searchParams: Promise.resolve({ status: 'done' }) }));
    expect(done).toContain('Fixed already.');
    expect(done).not.toContain('Map is blank.');
    expect(done).toContain('name="filter" value="done"');
  });
});
