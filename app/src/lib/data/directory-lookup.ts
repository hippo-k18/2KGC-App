import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { doc, getDoc } from 'firebase/firestore';

import { COLLECTIONS, DELETED_USER_ID, migrateInterests } from '@kgc/shared';

import { isFixtureId } from '@/data/demo/ids';
import { useAuth } from '@/lib/auth/auth-provider';
import { uidsToFetch, type LookupSlot } from '@/lib/data/directory-lookup-core';
import type { DirectoryEntry } from '@/lib/data/directory';
import { getDb, isFirebaseConfigured } from '@/lib/firebase/client';

/**
 * Directory entries read one by one (T599), for when the attendee list is
 * switched off and the rules refuse the list query.
 *
 * Messages, Community and the thread screen name people they already know of
 * by uid. With the list open they find them in `useDirectory()`; with it shut
 * they ask here, and each uid is one `get`, which the rules still allow. Held
 * for the life of the process with a ten-minute freshness, like a phone book
 * rather than a listener: a name changing mid-conversation is not worth a
 * listener per person.
 *
 * An absent entry (somebody hidden from the directory) is held as `null`, so
 * it is not asked again on every render, and reads as unknown to the caller.
 */
const held = new Map<string, LookupSlot & { entry: DirectoryEntry | null }>();
const inFlight = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

function notify() {
  version += 1;
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

const skip = (uid: string) => isFixtureId(uid) || uid === DELETED_USER_ID;

function request(uids: Iterable<string | null | undefined>) {
  if (!isFirebaseConfigured()) return;
  for (const uid of uidsToFetch(uids, held, inFlight, Date.now(), skip)) {
    inFlight.add(uid);
    getDoc(doc(getDb(), COLLECTIONS.directory, uid))
      .then((snap) => {
        const d = snap.exists() ? (snap.data() as Omit<DirectoryEntry, 'id'>) : null;
        const entry =
          d && typeof d.name === 'string'
            ? ({ ...d, id: snap.id, uid: d.uid ?? snap.id, interests: migrateInterests(d.interests) } as DirectoryEntry)
            : null;
        held.set(uid, { at: Date.now(), entry });
      })
      .catch((e) => {
        // Not held, so the next render asks again. Logged, not thrown: a name
        // that does not load leaves "Attendee", never a white screen.
        console.warn('[directory] lookup failed:', (e as Error).message);
      })
      .finally(() => {
        inFlight.delete(uid);
        notify();
      });
  }
}

/**
 * `(uid) => entry`, fetching on first sight. `enabled` false returns a lookup
 * that never fetches, for when the full list is open and already has them.
 */
export function useDirectoryLookup(enabled: boolean): (uid: string | null | undefined) => DirectoryEntry | undefined {
  const { user } = useAuth();
  const v = useSyncExternalStore(subscribe, () => version, () => version);
  const misses = useRef(new Set<string>());

  // Every render: whatever the screen asked about and did not find.
  useEffect(() => {
    if (!enabled || !user || !misses.current.size) return;
    const ask = [...misses.current];
    misses.current.clear();
    request(ask);
  });

  return useCallback(
    (uid: string | null | undefined) => {
      if (!enabled || !uid) return undefined;
      const slot = held.get(uid);
      if (!slot) misses.current.add(uid);
      return slot?.entry ?? undefined;
    },
    // `v` is the point: a new answer is a new function, so memoised callers redraw.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabled, v],
  );
}
