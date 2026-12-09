import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { getIdTokenResult, type User } from 'firebase/auth';
import { Timestamp, collection, doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { ref, uploadBytesResumable } from 'firebase/storage';
import { Platform } from 'react-native';

import {
  COLLECTIONS,
  FEEDBACK_IMAGE_MAX_BYTES,
  buildFeedbackPayload,
  feedbackImagePath,
  feedbackLimitDecision,
  feedbackLimitsFor,
} from '@kgc/shared';

import { withDeadline } from '@/lib/feedback/deadline';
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
 *
 * The demo login (T512) sends the comment, device facts and an optional
 * tester name, but no screenshot: `storage.rules` refuses it an upload, so
 * its document says `imagePath: ''` and nothing is uploaded. Its cap is the
 * demo one (60 an hour, no gap), since every tester shares its uid.
 */

/** True for the shared demo login, which sends feedback without a screenshot. */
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

/** The comment was saved but the screenshot did not upload (failed, timed out or cancelled). */
export class FeedbackImageFailed extends Error {}

/** The comment could not be saved in time: no answer from the server. */
export class FeedbackOffline extends Error {}

/** How long saving the comment may take, and then the upload, each at most. */
export const SAVE_DEADLINE_MS = 30_000;
export const UPLOAD_DEADLINE_MS = 60_000;

async function readLimit(uid: string) {
  const snap = await getDoc(doc(getDb(), COLLECTIONS.feedbackLimits, uid));
  if (!snap.exists()) return null;
  const d = snap.data() as { lastAt?: Timestamp; windowStart?: Timestamp; count?: number };
  if (!d.lastAt || !d.windowStart || typeof d.count !== 'number') return null;
  return { windowStart: d.windowStart, state: { lastAtMs: d.lastAt.toMillis(), windowStartMs: d.windowStart.toMillis(), count: d.count } };
}

const isDenied = (e: unknown) => (e as { code?: string })?.code === 'permission-denied';

/** A send in progress. `cancelUpload` stops the screenshot once the comment is saved. */
export interface FeedbackSend {
  done: Promise<string>;
  cancelUpload: () => void;
}

/**
 * Save the comment (one batch with `feedbackLimits`), call `onSaved`, then
 * upload the screenshot under one 60 s deadline that cancels the upload task.
 * One attempt only: a retry after a lost response would be refused by
 * `resource == null` and report a screenshot that did arrive as missing.
 *
 * `done` always settles: with the id, or with `FeedbackCapped`,
 * `FeedbackOffline`, `FeedbackTooLarge`, `FeedbackImageFailed` or another
 * error. Nothing here waits on the SDK without a deadline of our own.
 */
export function sendFeedback(
  {
    user,
    png,
    comment,
    screen,
    demo = false,
    senderName,
  }: {
    user: User;
    /** The marked-up screenshot; null for the demo login, which sends none. */
    png: Blob | null;
    comment: string;
    screen: string;
    demo?: boolean;
    senderName?: string;
  },
  onSaved: () => void,
): FeedbackSend {
  let cancel: (() => void) | null = null;
  let cancelled = false;

  const done = (async () => {
    const image = demo ? null : png;
    if (!demo && !image) throw new Error('No screenshot to send');
    if (image && image.size > FEEDBACK_IMAGE_MAX_BYTES) throw new FeedbackTooLarge('Screenshot over 5 MB');
    const policy = feedbackLimitsFor(demo);
    const db = getDb();

    const id = await withDeadline(
      (async () => {
        const limit = await readLimit(user.uid);
        // The daily cap is checked here so the attendee hears why. The 30 s
        // gap is left to the rules, which use the server's clock: a phone
        // clock running fast or slow would otherwise mislead in either
        // direction. A refusal by the rules is reported as the gap below.
        const decision = feedbackLimitDecision(limit?.state ?? null, Date.now(), policy);
        if (!decision.ok && decision.reason === 'daily') throw new FeedbackCapped('daily');
        const resetWindow = decision.ok ? decision.resetWindow : false;
        const count = decision.ok ? decision.count : (limit?.state.count ?? 0) + 1;

        const newId = doc(collection(db, COLLECTIONS.feedback)).id;
        const payload = buildFeedbackPayload({
          id: newId,
          uid: user.uid,
          comment,
          screen,
          ...deviceFacts(),
          withImage: !demo,
          ...(demo ? { senderName } : {}),
        });
        const batch = writeBatch(db);
        batch.set(doc(db, COLLECTIONS.feedback, newId), { ...payload, createdAt: serverTimestamp() });
        batch.set(doc(db, COLLECTIONS.feedbackLimits, user.uid), {
          lastAt: serverTimestamp(),
          // The rules want the day's start sent back exactly as stored.
          windowStart: resetWindow || !limit ? serverTimestamp() : limit.windowStart,
          count,
          lastId: newId,
        });
        try {
          await batch.commit();
        } catch (e) {
          if (!isDenied(e)) throw e;
          const again = await readLimit(user.uid).catch(() => null);
          const now = feedbackLimitDecision(again?.state ?? null, Date.now(), policy);
          throw new FeedbackCapped(!now.ok && now.reason === 'daily' ? 'daily' : 'wait');
        }
        return newId;
      })(),
      SAVE_DEADLINE_MS,
      () => new FeedbackOffline('No answer saving the comment'),
    );

    if (!image) return id;
    onSaved();
    if (cancelled) throw new FeedbackImageFailed('cancelled');

    const task = uploadBytesResumable(ref(getFirebaseStorage(), feedbackImagePath(user.uid, id)), image, {
      contentType: 'image/png',
    });
    const upload = new Promise<void>((resolve, reject) => {
      cancel = () => {
        cancelled = true;
        task.cancel();
        reject(new FeedbackImageFailed('cancelled'));
      };
      task.then(
        () => resolve(),
        (e: Error) => reject(new FeedbackImageFailed(e.message)),
      );
    });
    try {
      await withDeadline(upload, UPLOAD_DEADLINE_MS, () => {
        task.cancel();
        return new FeedbackImageFailed('timed out');
      });
    } finally {
      cancel = null;
    }
    return id;
  })();

  return {
    done,
    cancelUpload: () => {
      cancelled = true;
      cancel?.();
    },
  };
}
