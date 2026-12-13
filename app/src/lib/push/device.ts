import AsyncStorage from '@react-native-async-storage/async-storage';
import { deleteDoc, doc } from 'firebase/firestore';

import { COLLECTIONS, SUBCOLLECTIONS } from '@kgc/shared';

import { allConferences } from '@/lib/conference/conference';
import { getDb, getFirebaseAuth } from '@/lib/firebase/client';

import { DEVICE_ID_KEY, deviceIdFrom } from './push-core';

/**
 * The install id and Sign out's half of push (T562). Kept apart from
 * `registration.ts` so the sign-out path loads neither expo-notifications nor
 * react-native (the data-layer unit tests import it). On web there is no token,
 * and the delete finds nothing.
 */

const kgc = () => allConferences()['kgc-2027'];

let written: string | null = null;
/** `uid:token` last written from this process, so an unchanged token is not rewritten. */
export const lastWritten = () => written;
export const setLastWritten = (v: string | null) => {
  written = v;
};

let deviceIdCache: string | null = null;

/** This install's id, made on first use and kept on the phone. */
export async function deviceId(): Promise<string> {
  if (deviceIdCache) return deviceIdCache;
  let id = await AsyncStorage.getItem(DEVICE_ID_KEY).catch(() => null);
  if (!id) {
    const bytes = new Uint8Array(16);
    const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
    if (c?.getRandomValues) c.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    id = deviceIdFrom(bytes);
    await AsyncStorage.setItem(DEVICE_ID_KEY, id).catch(() => undefined);
  }
  deviceIdCache = id;
  return id;
}

/** Sign out: this phone stops getting the account's notifications. Never throws. */
export async function unregisterPush(): Promise<void> {
  written = null;
  try {
    const auth = getFirebaseAuth(kgc());
    await auth.authStateReady().catch(() => undefined);
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    const gone = deleteDoc(doc(getDb(kgc()), COLLECTIONS.users, uid, SUBCOLLECTIONS.pushTokens, await deviceId()));
    // Offline, the delete waits for the server for ever. Sign out must not:
    // it stays queued and goes through if the app reconnects before sign-out
    // completes, and otherwise the server prunes the token once Apple says so.
    await Promise.race([gone, new Promise((r) => setTimeout(r, 3000))]);
  } catch (e) {
    console.warn('[push] could not remove the token:', (e as Error).message);
  }
}
