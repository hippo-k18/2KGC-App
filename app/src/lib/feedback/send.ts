import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { getIdTokenResult, type User } from 'firebase/auth';
import { collection, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { ref, uploadBytes } from 'firebase/storage';
import { Platform } from 'react-native';

import { COLLECTIONS, FEEDBACK_IMAGE_MAX_BYTES, buildFeedbackPayload, feedbackImagePath } from '@kgc/shared';

import { getDb, getFirebaseStorage } from '@/lib/firebase/client';

/**
 * Sending in-app feedback (T481): the marked-up screenshot to Storage, then
 * the `feedback/{id}` document that points at it. `firestore.rules` and
 * `storage.rules` pin both; `buildFeedbackPayload()` in `@kgc/shared` is the
 * one place the document is shaped.
 *
 * Image first, so a document never names a file that is not there. If the
 * document write fails after the upload, the file is an orphan the team never
 * sees; attendees cannot delete from that folder, by design.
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

  const id = doc(collection(getDb(), COLLECTIONS.feedback)).id;
  const payload = buildFeedbackPayload({ id, uid: user.uid, comment, screen, ...deviceFacts() });

  await uploadBytes(ref(getFirebaseStorage(), feedbackImagePath(user.uid, id)), png, {
    contentType: 'image/png',
  });
  await setDoc(doc(getDb(), COLLECTIONS.feedback, id), { ...payload, createdAt: serverTimestamp() });
  return id;
}
