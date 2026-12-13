import AsyncStorage from '@react-native-async-storage/async-storage';
import { signOut } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { useEffect, useSyncExternalStore } from 'react';

import { COLLECTIONS, type UserDoc } from '@kgc/shared';

import { CONFERENCE_IDS, type ConferenceId } from '@/lib/conference/conference-core';
import { activeConference, allConferences } from '@/lib/conference/conference';
import {
  editsFromMyProfile,
  myProfileFrom,
  MY_PROFILE_KEY,
  MY_PROFILE_PENDING_KEY,
  parseMyProfile,
  parsePending,
  pendingAfterChange,
  serializeMyProfile,
  storedMyProfileFor,
  shouldApplyOnSignIn,
  type MyProfile,
  type MyProfileEdits,
  type StoredProfileLike,
} from '@/lib/conference/my-profile-core';
import { clearSignedOutUserData } from '@/lib/auth/sign-out-cleanup';
import { unregisterPush } from '@/lib/push/device';
import { getDb, getFirebaseAuth } from '@/lib/firebase/client';
import { saveProfile } from '@/lib/profile/save-profile';

/**
 * My profile on this device (T522), and the only path by which anything goes
 * from one conference's project to the other: the person's own typed fields,
 * through `editsFromMyProfile`, into that project's own `saveProfile`.
 */

let current: MyProfile | null | undefined;
/** The KGC account `current` was read for. */
let currentOwner: string | null | undefined;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** The signed-in KGC account (the live project's Auth), after its session has loaded. */
async function kgcUid(): Promise<string | null> {
  const auth = getFirebaseAuth(allConferences()['kgc-2027']);
  await auth.authStateReady().catch(() => {});
  return auth.currentUser?.uid ?? null;
}

async function load(): Promise<MyProfile | null> {
  const owner = await kgcUid();
  if (current !== undefined && currentOwner === owner) return current;
  current = storedMyProfileFor(await AsyncStorage.getItem(MY_PROFILE_KEY).catch(() => null), owner);
  currentOwner = owner;
  emit();
  return current;
}

/** Forget My profile on this phone: on Sign out, it must not outlive the session. */
async function forget(): Promise<void> {
  current = null;
  currentOwner = null;
  emit();
  await AsyncStorage.multiRemove([MY_PROFILE_KEY, MY_PROFILE_PENDING_KEY]).catch(() => {});
}

/** My profile as stored on this phone, once read. */
export const loadMyProfile = load;

/**
 * The KGC account's profile is the source of My profile (T522 addendum 2).
 * On a phone that has none yet, a KGC profile the person already set up (on
 * another phone, or before this version) becomes it, and the demo waits for it.
 */
export async function adoptKgcProfile(profile: (StoredProfileLike & { onboarded?: unknown }) | null): Promise<void> {
  if (activeConference().id !== 'kgc-2027' || !profile || profile.onboarded !== true) return;
  if (await load()) return;
  const next = myProfileFrom({}, profile, Date.now());
  if (!next) return;
  await store(next);
  await writePending(pendingAfterChange(CONFERENCE_IDS, ['kgc-2027']));
}

async function store(next: MyProfile | null): Promise<void> {
  const owner = await kgcUid();
  // Never kept without a KGC account to belong to.
  if (!owner) return;
  current = next;
  currentOwner = owner;
  emit();
  if (next) await AsyncStorage.setItem(MY_PROFILE_KEY, serializeMyProfile(next, owner)).catch(() => {});
}

async function readPending(): Promise<ConferenceId[]> {
  return parsePending(await AsyncStorage.getItem(MY_PROFILE_PENDING_KEY).catch(() => null));
}

async function writePending(list: ConferenceId[]): Promise<void> {
  await AsyncStorage.setItem(MY_PROFILE_PENDING_KEY, JSON.stringify(list)).catch(() => {});
}

export function useMyProfile(): MyProfile | null | undefined {
  useEffect(() => {
    void load();
  }, []);
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

/**
 * Called after a profile save inside a conference (Edit profile, the welcome
 * sheet): that conference has it; every other one waits for it.
 */
export async function rememberMyProfile(
  edits: Partial<MyProfileEdits>,
  stored: Parameters<typeof myProfileFrom>[1],
): Promise<void> {
  const next = myProfileFrom(edits, stored, Date.now());
  if (!next) return;
  await store(next);
  await writePending(pendingAfterChange(CONFERENCE_IDS, [activeConference().id]));
}

/** The signed-in uid of one conference's account, after its persisted session has loaded. */
async function signedInUid(id: ConferenceId): Promise<string | null> {
  const auth = getFirebaseAuth(allConferences()[id]);
  await auth.authStateReady();
  return auth.currentUser?.uid ?? null;
}

/**
 * From the picker: save My profile on the device and write it to every
 * conference account signed in on this phone, each into its own project.
 * The ones signed out (or unreachable) get it at their next sign-in.
 */
export async function saveMyProfileEverywhere(edits: MyProfileEdits): Promise<{ delivered: ConferenceId[] }> {
  const next = parseMyProfile({
    ...edits,
    photoURL: current?.photoURL,
    updatedAt: Date.now(),
  });
  if (!next) throw new Error('Enter your name.');
  await store(next);
  const delivered: ConferenceId[] = [];
  for (const id of CONFERENCE_IDS) {
    const conference = allConferences()[id];
    try {
      const uid = await signedInUid(id);
      if (!uid) continue;
      const db = getDb(conference);
      const snap = await getDoc(doc(db, COLLECTIONS.users, uid));
      await saveProfile(uid, (snap.data() as UserDoc | undefined) ?? null, editsFromMyProfile(next), db);
      delivered.push(id);
    } catch (e) {
      console.warn('[my-profile] could not update', id, (e as Error).message);
    }
  }
  await writePending(pendingAfterChange(CONFERENCE_IDS, delivered));
  return { delivered };
}

/** Which conferences have an account signed in on this phone. */
export async function signedInConferences(): Promise<ConferenceId[]> {
  const out: ConferenceId[] = [];
  for (const id of CONFERENCE_IDS) {
    if (await signedInUid(id).catch(() => null)) out.push(id);
  }
  return out;
}

/** "Sign out everywhere": every conference account on this phone, the KGC account included. */
export async function signOutEverywhere(): Promise<void> {
  // First, while the account can still delete its own token (T562).
  await unregisterPush();
  for (const id of CONFERENCE_IDS) {
    const auth = getFirebaseAuth(allConferences()[id]);
    await auth.authStateReady().catch(() => {});
    if (auth.currentUser) await signOut(auth).catch(() => {});
  }
  await forget();
  // Stamps, cached badges and the feedback name go too (T531).
  await clearSignedOutUserData();
}

/**
 * Inside a conference, once its profile has loaded: write My profile there if
 * it is waiting for it, or if this account has never been set up.
 */
export async function applyMyProfileOnSignIn(
  uid: string,
  profile: Partial<UserDoc> | null,
): Promise<boolean> {
  const my = await load();
  const pending = await readPending();
  const id = activeConference().id;
  if (!shouldApplyOnSignIn(id, my, pending, profile)) return false;
  await saveProfile(uid, profile, editsFromMyProfile(my!));
  await writePending(pending.filter((c) => c !== id));
  return true;
}
