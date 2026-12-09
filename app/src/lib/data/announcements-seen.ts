import { useCallback, useEffect, useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { scopedKey } from '@/lib/conference/conference';
import { nextSeenMark } from '@/lib/data/announcements-seen-core';

/**
 * Which organizer announcements this phone has already listed, kept on the
 * device only (AsyncStorage), per signed-in account. Nothing about reading
 * them is sent anywhere, so the "N new" count on Community is this phone's
 * view, not a server-side unread state.
 *
 * One small store shared by the Community row and the announcements list, so
 * opening the list clears the count on the row behind it at once.
 */
const KEY = (uid: string) => `kgc.announcementsSeen.${uid}`;

const marks = new Map<string, number | null>();
const loading = new Set<string>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function load(uid: string) {
  if (marks.has(uid) || loading.has(uid)) return;
  loading.add(uid);
  AsyncStorage.getItem(KEY(uid))
    .then((raw) => {
      const n = raw == null ? null : Number(raw);
      if (!marks.has(uid)) marks.set(uid, Number.isFinite(n) ? n : null);
    })
    .catch(() => {
      if (!marks.has(uid)) marks.set(uid, null);
    })
    .finally(() => {
      loading.delete(uid);
      emit();
    });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * The newest announcement time this phone has listed. `undefined` while the
 * stored value loads, so the row does not flash "N new" for a moment on every
 * launch; `null` when nothing has been seen yet.
 */
export function useAnnouncementsSeen(account: string | undefined): {
  seenUpTo: number | null | undefined;
  markSeen: (createdAtMs: readonly (number | null)[]) => void;
} {
  // Per conference (T522): one email has the same uid in both projects.
  const uid = account ? scopedKey(account) : undefined;
  useEffect(() => {
    if (uid) load(uid);
  }, [uid]);
  const seenUpTo = useSyncExternalStore(
    subscribe,
    () => (uid && marks.has(uid) ? marks.get(uid) : undefined),
  );
  const markSeen = useCallback(
    (createdAtMs: readonly (number | null)[]) => {
      if (!uid || !marks.has(uid)) return;
      const current = marks.get(uid) ?? null;
      const next = nextSeenMark(createdAtMs, current);
      if (next === current) return;
      marks.set(uid, next);
      emit();
      if (next != null) void AsyncStorage.setItem(KEY(uid), String(next)).catch(() => undefined);
    },
    [uid],
  );
  return { seenUpTo, markSeen };
}
