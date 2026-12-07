import AsyncStorage from '@react-native-async-storage/async-storage';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { useCallback, useEffect, useRef, useState } from 'react';

import { COLLECTIONS } from '@kgc/shared';

import { useAuth } from '@/lib/auth/auth-provider';
import { googleMode, takeGooglePhoto } from '@/lib/auth/google';
import { getDb } from '@/lib/firebase/client';
import { importGooglePhoto } from '@/lib/photo/photo';
import { googlePhotoAtSize } from '@/lib/photo/photo-core';
import { scopedKey } from '@/lib/conference/conference';

import { welcomeNeeded, welcomeStorageKey } from './welcome-core';

/**
 * Whether this account still has the first-run welcome to see (T498), and the
 * call that marks it seen. See `welcome-core.ts` for the rule.
 *
 * Someone who signed in with Google gets their Google photo as the default
 * when they have none, so the welcome sheet already shows their face. That
 * used to happen before the separate "Add a photo" step, which this replaces.
 */
export function useWelcome(): { needed: boolean | undefined; finish: () => void } {
  const { user, profile, isDemo } = useAuth();
  const uid = user?.uid ?? null;
  const [stored, setStored] = useState<{ uid: string; seen: boolean } | null>(null);
  const seenHere = uid && stored?.uid === uid ? stored.seen : undefined;
  const googleTried = useRef<string | null>(null);

  useEffect(() => {
    if (!uid) return;
    let live = true;
    AsyncStorage.getItem(scopedKey(welcomeStorageKey(uid)))
      .then((v) => live && setStored({ uid, seen: v === '1' }))
      .catch(() => live && setStored({ uid, seen: false }));
    return () => {
      live = false;
    };
  }, [uid]);

  const needed = uid
    ? welcomeNeeded({ profileLoaded: Boolean(profile), welcomedAt: profile?.welcomedAt, seenHere })
    : false;

  useEffect(() => {
    if (!needed || !uid || isDemo || profile?.photoURL || googleTried.current === uid) return;
    googleTried.current = uid;
    if (googleMode() !== 'native') return;
    const google = googlePhotoAtSize(takeGooglePhoto());
    if (google) void importGooglePhoto(uid, google, profile);
  }, [needed, uid, isDemo, profile]);

  const finish = useCallback(() => {
    if (!uid) return;
    setStored({ uid, seen: true });
    void AsyncStorage.setItem(scopedKey(welcomeStorageKey(uid)), '1').catch(() => undefined);
    if (isDemo) return;
    // Once per account, on any phone. Refused until the rules allowing the
    // field are published; the flag on this phone covers that.
    void updateDoc(doc(getDb(), COLLECTIONS.users, uid), { welcomedAt: serverTimestamp() }).catch(
      (e: unknown) => console.warn('[welcome] could not record it:', (e as Error).message),
    );
  }, [uid, isDemo]);

  return { needed, finish };
}
