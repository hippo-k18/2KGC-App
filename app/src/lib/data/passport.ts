import { useMemo } from 'react';

import { useAuth } from '@/lib/auth/auth-provider';
import { useLocalSet } from '@/lib/local-set';
import { passportProgress, type PassportBooth } from '@/lib/data/passport-core';

/**
 * AsyncStorage key for the stamps. Device-local on purpose: the passport is
 * for the attendee, it includes sample booths whose ids must never reach
 * Firestore, and no rule or reader exists for it on the server.
 *
 * Per account (T531): keyed by uid, and cleared at sign-out
 * (`sign-out-cleanup-core.ts`). The device-wide key builds up to 7 used showed
 * one person's stamps to the next person on the phone.
 */
export const PASSPORT_KEY = 'kgc.booth-passport';
export const passportKey = (uid: string | null | undefined) => `${PASSPORT_KEY}.${uid ?? 'signed-out'}`;

/** The stamp set, shared by every screen that shows it. */
export function usePassport() {
  const { user } = useAuth();
  const { values, has, toggle } = useLocalSet(passportKey(user?.uid));
  return {
    stamped: values,
    isStamped: has,
    /** Stamping is one-way from the button; `on` false is the undo path. */
    stamp: (id: string, on = true) => toggle(id, on),
  };
}

/** Progress over a given list of booths. */
export function usePassportProgress(booths: readonly PassportBooth[]) {
  const { stamped } = usePassport();
  return useMemo(() => passportProgress(booths, stamped), [booths, stamped]);
}
