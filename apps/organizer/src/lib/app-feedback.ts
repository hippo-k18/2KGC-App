import 'server-only';

import { FieldValue, type Firestore, type Timestamp } from 'firebase-admin/firestore';
import { COLLECTIONS, type FeedbackStatus } from '@kgc/shared';
import {
  countByStatus,
  expectedImagePath,
  isFeedbackId,
  senderName,
  toFeedbackRow,
  type FeedbackRow,
} from './app-feedback-core';
import { appendAudit } from './audit';
import { recordError } from './errors';
import { db } from './firestore';
import { readPrivateObject } from './uploads';

/**
 * The App Feedback store (T481). The rules are in `app-feedback-core.ts`; this
 * is the Firestore and Storage half, so it is `server-only`.
 *
 * Everything runs under the Admin SDK. The images are uploaded by the app's
 * client SDK, so each one does carry a Firebase download token, but nothing
 * here reads or hands it out: the image route streams the bytes. Attendees
 * cannot get the token (`getDownloadURL` needs read, which `storage.rules`
 * gives only to the organizer claim); an app account holding that claim
 * could mint a lasting link.
 */

const col = () => db().collection(COLLECTIONS.feedback);

const ms = (t: unknown) => (t && typeof (t as Timestamp).toMillis === 'function' ? (t as Timestamp).toMillis() : 0);

/** `getAll` takes any number of refs, but a few hundred in one call is a large request; chunk it. */
async function readNames(store: Firestore, uids: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const unique = [...new Set(uids.filter((u) => u && !u.includes('/')))];
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const [users, dir] = await Promise.all([
      store.getAll(...chunk.map((u) => store.collection(COLLECTIONS.users).doc(u))),
      store.getAll(...chunk.map((u) => store.collection(COLLECTIONS.directory).doc(u))),
    ]);
    chunk.forEach((u, j) => names.set(u, senderName(users[j].data(), dir[j].data())));
  }
  return names;
}

/**
 * Newest first, at most 500. Filtered here rather than in the query, so the
 * screen needs no composite index: one field ordered is free.
 */
export async function listFeedback(
  status?: FeedbackStatus,
): Promise<{ rows: FeedbackRow[]; counts: Record<FeedbackStatus, number> }> {
  const all = await feedbackRowsFrom(db());
  return { rows: status ? all.filter((r) => r.status === status) : all, counts: countByStatus(all) };
}

/**
 * Every report in one project's store, newest first, at most 500, names read
 * from that same store. `listFeedback` passes the live store; the Demo
 * Conference reader (`demo-feedback.ts`) passes the demo one.
 */
export async function feedbackRowsFrom(store: Firestore): Promise<FeedbackRow[]> {
  const snap = await store.collection(COLLECTIONS.feedback).orderBy('createdAt', 'desc').limit(500).get();
  const names = await readNames(store, snap.docs.map((d) => String(d.data().uid ?? '')));
  return snap.docs.map((d) => {
    const data = d.data();
    return toFeedbackRow(d.id, data, senderName(undefined, { name: names.get(String(data.uid ?? '')) }), ms(data.createdAt));
  });
}

/** How many are `new`, for the rail. One aggregation read; zero on any error. */
export async function newFeedbackCount(): Promise<number> {
  try {
    const agg = await col().where('status', '==', 'new').count().get();
    return agg.data().count;
  } catch (err) {
    recordError('app-feedback.count', err);
    return 0;
  }
}

/** Move one report to `next`. False when it does not exist or the write failed. */
export async function setFeedbackStatus(id: string, next: FeedbackStatus, actor: string): Promise<boolean> {
  if (!isFeedbackId(id)) return false;
  const ref = col().doc(id);
  let before: FeedbackStatus | undefined;
  try {
    before = await db().runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new Error('not-found');
      tx.update(ref, { status: next, updatedAt: FieldValue.serverTimestamp(), updatedBy: actor });
      return snap.data()?.status === 'done' ? 'done' : 'new';
    });
  } catch (err) {
    if (!(err instanceof Error && err.message === 'not-found')) recordError('app-feedback.status', err);
    return false;
  }
  if (before !== next) {
    await appendAudit({
      actor,
      action: 'feedback.setStatus',
      targetPath: ref.path,
      targetId: id,
      before: { status: before },
      after: { status: next },
    });
  }
  return true;
}

/**
 * The bytes of one report's screenshot, or null. Read only from the path the
 * rules let the sender write, `feedback/{uid}/{id}.png`: a document whose
 * `imagePath` names anything else is refused rather than followed.
 */
export async function readFeedbackImage(id: string): Promise<Buffer | null> {
  if (!isFeedbackId(id)) return null;
  const snap = await col().doc(id).get();
  if (!snap.exists) return null;
  const data = snap.data() ?? {};
  const path = expectedImagePath(id, data.uid, data.imagePath);
  if (!path) return null;
  return readPrivateObject(path);
}
