import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'expo-router';

import { useAuth } from '@/lib/auth/auth-provider';
import { googleMode, takeGooglePhoto } from '@/lib/auth/google';

import { importGooglePhoto } from './photo';
import { googlePhotoAtSize, shouldPromptForPhoto } from './photo-core';

/**
 * "Add a photo so people can find you", once, after sign-in (T496).
 *
 * Shown to a signed-in attendee whose profile has loaded with no photo, unless
 * they chose Not now on this phone. Not now is remembered per account and per
 * phone, and Me keeps an "Add a photo" row, so the step is never lost and
 * never nags. The demo login is never asked: the rules refuse its uploads.
 *
 * Someone who signed in with Google gets their Google photo instead, quietly,
 * when Google sign-in is configured in this build (`googleMode()`); the step
 * is only shown if that import does not work.
 */
const skipKey = (uid: string) => `kgc.photoPrompt.skipped.${uid}`;

export async function skipPhotoPrompt(uid: string) {
  await AsyncStorage.setItem(skipKey(uid), '1').catch(() => undefined);
}

/** Paths the step must not cover: the gates and the step itself. */
const QUIET = ['/login', '/change-password', '/add-photo', '/'];

export function usePhotoPrompt() {
  const { user, profile, isDemo } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  // Whether this account skipped the step on this phone, keyed by uid so a
  // second account on the same phone never inherits the first one's answer.
  const [stored, setStored] = useState<{ uid: string; skipped: boolean } | null>(null);
  const skipped = user && stored?.uid === user.uid ? stored.skipped : null;
  const asked = useRef<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!user) {
      asked.current = null;
      return;
    }
    let live = true;
    const uid = user.uid;
    AsyncStorage.getItem(skipKey(uid))
      .then((v) => live && setStored({ uid, skipped: v === '1' }))
      .catch(() => live && setStored({ uid, skipped: false }));
    return () => {
      live = false;
    };
  }, [user]);

  useEffect(() => {
    if (!user || skipped === null || asked.current === user.uid) return;
    if (QUIET.includes(pathname)) return;
    if (
      !shouldPromptForPhoto({
        profileLoaded: Boolean(profile),
        photoURL: profile?.photoURL,
        skipped,
        demo: isDemo,
      })
    ) {
      return;
    }
    asked.current = user.uid;

    const google = googleMode() === 'native' ? googlePhotoAtSize(takeGooglePhoto()) : null;
    void (async () => {
      if (google) {
        const res = await importGooglePhoto(user.uid, google, profile);
        if (res.ok) return;
      }
      // A beat after the first screen settles, so the sheet slides over Home
      // rather than racing the navigator as it mounts.
      // Not cancelled when a dependency changes (a profile snapshot lands in
      // the meantime), only when this account is no longer the one signed in.
      setTimeout(() => {
        if (mounted.current && asked.current === user.uid) router.push('/add-photo');
      }, 700);
    })();
  }, [user, profile, skipped, isDemo, pathname, router]);
}
