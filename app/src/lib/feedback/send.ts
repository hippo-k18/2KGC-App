import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { getIdTokenResult, type User } from 'firebase/auth';
import { Timestamp, collection, doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { ref, uploadBytes } from 'firebase/storage';
import { Platform } from 'react-native';

import {
  COLLECTIONS,
  FEEDBACK_IMAGE_MAX_BYTES,
  buildFeedbackPayload,
  feedbackImagePath,
  feedbackLimitDecision,
  type FeedbackLimitDecision,
} from '@kgc/shared';

import { getDb, getFirebaseStorage } from '@/lib/firebase/client';

/**
 * Sending in-app feedback (T481): the `feedback/{id}` document, then the
 * marked-up screenshot it names. `firestore.rules` and `storage.rules` pin
 * both; `buildFeedbackPayload()` in `@kgc/shared` is the one place the
 * document is shaped.
 *
 * Document first (round 2): it goes in one batch with the attendee's
 * `feedbackLimits/{uid}`, which is how the rules hold the cap (30 s apart, 20
 * a day), and Storage admits the image only once that document exists. So
 * there are no orphan files; at worst a document whose image failed to
 * upload, which the dashboard shows without a screenshot.
 */

/** The demo login's password is public, so the rules refuse it; say so before it draws anything. */
export async function isDemoAccount(user: User): Promise<boolean> {
  try {
    const { claims } = await getIdTokenResult(user);
    return claims.demo === true;
  } catch {
    return false;
  }
}

/** Device and build facts for the document. Each one may be missing; the payload fills blanks. */
export function deviceFacts() {
  const config = Constants.expoConfig;
  return {
    deviceModel: Device.modelName ?? '',
    os: Platform.OS,
    osVersion: Device.osVersion ?? String(Platform.Version ?? ''),
    appVersion: config?.version ?? '',
    buildNumber: Platform.OS === 'ios' ? (config?.ios?.buildNumber ?? '') : String(config?.android?.versionCode ?? ''),
  };
}

export class FeedbackTooLarge extends Error {}

/** The cap refused this send. `reason` says which part. */
export class FeedbackCapped extends Error {
  constructor(public readonly reason: 'wait' | 'daily') {
    super(`Feedback cap: ${reason}`);
  }
}

/** The comment was saved but the screenshot did not upload. */
export class FeedbackImageFailed extends Error {}

async function readLimit(uid: string) {
  const snap = await getDoc(doc(getDb(), COLLECTIONS.feedbackLimits, uid));
  if (!snap.exists()) return null;
  const d = snap.data() as { lastAt?: Timestamp; windowStart?: Timestamp; count?: number };
  if (!d.lastAt || !d.windowStart || typeof d.count !== 'number') return null;
  return { windowStart: d.windowStart, state: { lastAtMs: d.lastAt.toMillis(), windowStartMs: d.windowStart.toMillis(), count: d.count } };
}

function refused(decision: FeedbackLimitDecision): decision is Extract<FeedbackLimitDecision, { ok: false }> {
  return !decision.ok;
}

export async function sendFeedback({
  user,
  png,
  comment,
  screen,
}: {
  user: User;
  png: Blob;
  comment: string;
  screen: string;
}): Promise<string> {
  if (png.size > FEEDBACK_IMAGE_MAX_BYTES) throw new FeedbackTooLarge('Screenshot over 5 MB');

  const db = getDb();
  const limit = await readLimit(user.uid);
  const decision = feedbackLimitDecision(limit?.state ?? null, Date.now());
  if (refused(decision)) throw new FeedbackCapped(decision.reason);

  const id = doc(collection(db, COLLECTIONS.feedback)).id;
  const payload = buildFeedbackPayload({ id, uid: user.uid, comment, screen, ...deviceFacts() });

  const batch = writeBatch(db);
  batch.set(doc(db, COLLECTIONS.feedback, id), { ...payload, createdAt: serverTimestamp() });
  batch.set(doc(db, COLLECTIONS.feedbackLimits, user.uid), {
    lastAt: serverTimestamp(),
    // The rules want the day's start sent back exactly as stored.
    windowStart: decision.resetWindow || !limit ? serverTimestamp() : limit.windowStart,
    count: decision.count,
    lastId: id,
  });
  try {
    await batch.commit();
  } catch (e) {
    // The phone's clock and the server's can disagree about the 30 s; ask
    // again so a refusal by the cap reads as one.
    const again = await readLimit(user.uid).catch(() => null);
    const now = feedbackLimitDecision(again?.state ?? null, Date.now());
    if (refused(now)) throw new FeedbackCapped(now.reason);
    throw e;
  }

  const storage = getFirebaseStorage();
  // The SDK keeps retrying an upload for 10 minutes by default, all of it
  // behind a spinner. A minute is plenty on venue wifi; after that the
  // attendee hears the comment went in without the picture.
  storage.maxUploadRetryTime = 60_000;
  const imageRef = ref(storage, feedbackImagePath(user.uid, id));
  try {
    await uploadBytes(imageRef, png, { contentType: 'image/png' });
  } catch {
    try {
      await uploadBytes(imageRef, png, { contentType: 'image/png' });
    } catch (e) {
      throw new FeedbackImageFailed((e as Error).message);
    }
  }
  return id;
}
