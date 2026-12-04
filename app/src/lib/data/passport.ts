import { useMemo } from 'react';

import { useLocalSet } from '@/lib/local-set';
import { passportProgress, type PassportBooth } from '@/lib/data/passport-core';

/**
 * AsyncStorage key for the stamps. Device-local on purpose: the passport is
 * for the attendee, it includes sample booths whose ids must never reach
 * Firestore, and no rule or reader exists for it on the server.
 */
export const PASSPORT_KEY = 'kgc.booth-passport';

/** The stamp set, shared by every screen that shows it. */
export function usePassport() {
  const { values, has, toggle } = useLocalSet(PASSPORT_KEY);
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
