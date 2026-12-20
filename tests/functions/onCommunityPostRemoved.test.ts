/**
 * `onCommunityPostRemoved` (T615) against the real Firestore, Storage and
 * Functions emulators: an author's Delete takes the photo out of Storage; a
 * moderator's Hide, a photo another post uses, and a second run leave it.
 *
 * Run with: npm run test:functions (Storage emulator included).
 */
import { getApps, initializeApp } from 'firebase-admin/app';
import type { Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { connectToEmulator } from './lib/emulator.js';

const PROJECT = 'kgc-conference-app-and-website';
const BUCKET = `${PROJECT}.appspot.com`;
const A = 'photo-author';
let db: Firestore;
let n = 0;

beforeAll(() => {
  if (!process.env.FIREBASE_STORAGE_EMULATOR_HOST) {
    throw new Error('Needs the Storage emulator (see npm run test:functions).');
  }
  if (!getApps().length) initializeApp({ projectId: PROJECT });
  db = connectToEmulator();
});

const bucket = () => getStorage().bucket(BUCKET);

/** Upload a photo the way the app does and file a post with its URL. */
async function postWithPhoto(id: string, opts: { file?: string; token?: string; status?: string } = {}) {
  const file = opts.file ?? `communityPhotos/${A}/${String(1797794873820 + n++)}.jpg`;
  const [exists] = await bucket().file(file).exists();
  if (!exists) await bucket().file(file).save(Buffer.from('jpeg'), { contentType: 'image/jpeg' });
  const imageUrl = `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/${encodeURIComponent(file)}?alt=media&token=${opts.token ?? 'tok-1'}`;
  await db.doc(`communityPosts/${id}`).set({
    eventId: 'kgc-2027', authorId: A, category: '', title: 'Hi', body: 'Say hi', status: opts.status ?? 'visible',
    replyCount: 0, reactionCount: 0, createdAt: new Date(), updatedAt: new Date(), imageUrl,
  });
  return file;
}

const exists = async (file: string) => (await bucket().file(file).exists())[0];
const remove = (id: string) => db.doc(`communityPosts/${id}`).update({ status: 'removed', removedAt: new Date() });

/** Wait for the trigger to have had its chance: a positive wait, then a quiet one. */
async function eventually(check: () => Promise<boolean>, ms = 15_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}
const settle = () => new Promise((r) => setTimeout(r, 4_000));

afterAll(async () => {
  await bucket().deleteFiles({ prefix: `communityPhotos/${A}/` }).catch(() => {});
});

describe('onCommunityPostRemoved', () => {
  it('deletes the photo when its author deletes the post, and keeps the post', async () => {
    const file = await postWithPhoto('ph-1');
    await remove('ph-1');
    expect(await eventually(async () => !(await exists(file)))).toBe(true);
    const post = (await db.doc('communityPosts/ph-1').get()).data()!;
    expect(post).toMatchObject({ status: 'removed', body: 'Say hi' });
    expect(post.imageUrl).toContain(encodeURIComponent(file));
    // A second write to the removed post, and a file already gone, are fine.
    await db.doc('communityPosts/ph-1').update({ updatedAt: new Date() });
  });

  it('keeps the photo of a post a moderator hid, so it can be restored', async () => {
    const file = await postWithPhoto('ph-2');
    await db.doc('communityPosts/ph-2').update({ status: 'hidden' });
    await settle();
    expect(await exists(file)).toBe(true);
  });

  it('keeps a photo another post still uses, whatever its token', async () => {
    const file = await postWithPhoto('ph-3');
    await postWithPhoto('ph-4', { file, token: 'tok-2', status: 'hidden' });
    await remove('ph-3');
    await settle();
    expect(await exists(file)).toBe(true);
    // Once the other post is deleted by its author too, the file goes.
    await remove('ph-4');
    expect(await eventually(async () => !(await exists(file)))).toBe(true);
  });

  it('never touches a file that is not the author\'s own upload', async () => {
    const other = 'communityPhotos/someone-else/1797794873999.jpg';
    await bucket().file(other).save(Buffer.from('jpeg'), { contentType: 'image/jpeg' });
    await db.doc('communityPosts/ph-5').set({
      eventId: 'kgc-2027', authorId: A, title: 'x', body: 'y', status: 'visible', replyCount: 0, reactionCount: 0,
      imageUrl: `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/${encodeURIComponent(other)}?alt=media&token=t`,
    });
    await remove('ph-5');
    await settle();
    expect(await exists(other)).toBe(true);
    await bucket().file(other).delete();
  });
});
