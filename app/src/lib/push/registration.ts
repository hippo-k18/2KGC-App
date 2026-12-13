import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { deleteField, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { Platform } from 'react-native';

import { COLLECTIONS, SUBCOLLECTIONS } from '@kgc/shared';

import { appVersionLabel } from '@/lib/app-version';
import { allConferences } from '@/lib/conference/conference';
import { getDb, getFirebaseAuth } from '@/lib/firebase/client';

import { deviceId, lastWritten, setLastWritten } from './device';
import { ASKED_KEY, shouldAsk, tokenFields, type PermissionState } from './push-core';

export { unregisterPush } from './device';

/**
 * Registering this phone for push (T562).
 *
 * Always against the KGC 2027 project and its account, whichever conference
 * is open: the Demo Conference sends no push, and a KGC room change matters
 * while someone is looking at the demo. The token is the raw APNs (or FCM)
 * device token from `getDevicePushTokenAsync`; Expo's push service is never
 * involved and nothing is registered with it.
 *
 * Web has no push here, so every call is a no-op there.
 */

export const PUSH_AVAILABLE = Platform.OS === 'ios' || Platform.OS === 'android';

const kgc = () => allConferences()['kgc-2027'];

export async function permissionState(): Promise<PermissionState> {
  if (!PUSH_AVAILABLE) return 'denied';
  try {
    const p = await Notifications.getPermissionsAsync();
    if (p.granted) return 'granted';
    // iOS provisional and ephemeral authorisations still deliver.
    const ios = p.ios?.status;
    if (ios === Notifications.IosAuthorizationStatus.PROVISIONAL || ios === Notifications.IosAuthorizationStatus.EPHEMERAL) {
      return 'granted';
    }
    return p.canAskAgain && p.status === 'undetermined' ? 'undetermined' : 'denied';
  } catch {
    return 'denied';
  }
}

/** Show the system prompt. Returns the state after it. */
export async function askPermission(): Promise<PermissionState> {
  if (!PUSH_AVAILABLE) return 'denied';
  await AsyncStorage.setItem(ASKED_KEY, '1').catch(() => undefined);
  try {
    await Notifications.requestPermissionsAsync({
      ios: { allowAlert: true, allowBadge: false, allowSound: true },
    });
  } catch {
    // Treated as a refusal below.
  }
  return permissionState();
}

/** The KGC account signed in on this phone, if it may register (ticket claim, not the shared demo login). */
async function kgcAccount(): Promise<string | null> {
  const auth = getFirebaseAuth(kgc());
  await auth.authStateReady().catch(() => undefined);
  const user = auth.currentUser;
  if (!user) return null;
  try {
    const claims = (await user.getIdTokenResult()).claims;
    if (claims.registered !== true || claims.demo === true) return null;
  } catch {
    return null;
  }
  return user.uid;
}

/**
 * Write this phone's token for the KGC account. With `ask`, shows the system
 * prompt first if it has never been shown. Never throws.
 *
 * `token` is passed by the token-change listener; otherwise it is fetched.
 */
export async function registerForPush(opts: { ask?: boolean; token?: string } = {}): Promise<PermissionState> {
  if (!PUSH_AVAILABLE) return 'denied';
  try {
    let state = await permissionState();
    if (opts.ask && state === 'undetermined') {
      const askedHere = (await AsyncStorage.getItem(ASKED_KEY).catch(() => null)) === '1';
      if (shouldAsk(state, askedHere)) state = await askPermission();
    }
    if (state !== 'granted') return state;

    const uid = await kgcAccount();
    if (!uid) return state;
    const token = opts.token ?? (await Notifications.getDevicePushTokenAsync()).data;
    const fields = tokenFields({
      uid,
      deviceId: await deviceId(),
      platform: Platform.OS,
      token,
      dev: __DEV__,
      appVersion: appVersionLabel(),
    });
    if (!fields) return state;
    const key = `${uid}:${fields.token}`;
    if (key === lastWritten()) return state;
    await setDoc(
      doc(getDb(kgc()), COLLECTIONS.users, uid, SUBCOLLECTIONS.pushTokens, fields.deviceId),
      { ...fields, updatedAt: serverTimestamp() },
      { merge: true },
    );
    setLastWritten(key);
    return state;
  } catch (e) {
    console.warn('[push] could not register:', (e as Error).message);
    return 'denied';
  }
}

/**
 * The running Live Activity's push token, or null once it has ended, on this
 * phone's token document. Only once the document exists; a phone without
 * notifications allowed has none and the activity updates from the app alone.
 */
export async function setLiveActivityToken(token: string | null): Promise<void> {
  if (!PUSH_AVAILABLE || !lastWritten()) return;
  try {
    const uid = await kgcAccount();
    if (!uid) return;
    await setDoc(
      doc(getDb(kgc()), COLLECTIONS.users, uid, SUBCOLLECTIONS.pushTokens, await deviceId()),
      { liveActivityToken: token ?? deleteField(), updatedAt: serverTimestamp() },
      { merge: true },
    );
  } catch (e) {
    console.warn('[push] could not save the Live Activity token:', (e as Error).message);
  }
}
