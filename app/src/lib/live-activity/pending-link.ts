import { useEffect } from 'react';
import { useRouter } from 'expo-router';

import { decideIncoming } from './pending-link-core';

/**
 * The queue behind `pending-link-core.ts` (T529): one held link, and whether
 * the app is past its entry. Module state, because `+native-intent.tsx` runs
 * outside React, before the root layout has mounted.
 */
let pending: string | null = null;
let appReady = false;

/** Called from `+native-intent.tsx` for every incoming link. */
export function interceptSystemPath(event: { path: string; initial: boolean }): string | null {
  const decision = decideIncoming({ ...event, appReady });
  if (decision.kind === 'pass') return event.path;
  pending = decision.target;
  return decision.routeTo;
}

/**
 * Opens the held link once `ready` is true: signed in, past the password,
 * welcome, tutorial and picker, with the conference's tabs on screen.
 * Mounted once, in the root navigator.
 */
export function usePendingLiveActivityLink(ready: boolean): void {
  const router = useRouter();
  useEffect(() => {
    appReady = ready;
    if (!ready || !pending) return;
    const target = pending;
    pending = null;
    router.push(target as never);
  }, [ready, router]);
  useEffect(
    () => () => {
      appReady = false;
    },
    [],
  );
}
