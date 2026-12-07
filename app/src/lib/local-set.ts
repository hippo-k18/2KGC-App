import { useCallback, useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { scopedKey } from '@/lib/conference/conference';

/**
 * A set of strings kept on this device only, shared by every screen that reads
 * the same key.
 *
 * Used for things that must never reach Firestore: saved sample sessions
 * (their ids are invented, see `fixture-fallback-core.ts`) and booth passport
 * stamps. Loaded once per key, written through on every change.
 */
interface Store {
  values: Set<string>;
  listeners: Set<() => void>;
  loaded: boolean;
}

const stores = new Map<string, Store>();

function storeFor(key: string): Store {
  let s = stores.get(key);
  if (!s) {
    const store: Store = { values: new Set(), listeners: new Set(), loaded: false };
    stores.set(key, store);
    s = store;
    AsyncStorage.getItem(key)
      .then((raw) => {
        const list = raw ? (JSON.parse(raw) as unknown) : [];
        if (Array.isArray(list)) {
          // Merge rather than replace, so a toggle made before the read
          // finished is not lost.
          store.values = new Set([...list.filter((v) => typeof v === 'string'), ...store.values]);
        }
      })
      .catch(() => {})
      .finally(() => {
        store.loaded = true;
        store.listeners.forEach((l) => l());
      });
  }
  return s;
}

/** Drop the in-memory copy of every set whose key matches, so it reloads from storage. */
export function forgetLocalSets(matches: (key: string) => boolean) {
  for (const [key, store] of stores) {
    if (!matches(key)) continue;
    stores.delete(key);
    store.values = new Set();
    store.listeners.forEach((l) => l());
  }
}

function persist(key: string, store: Store) {
  AsyncStorage.setItem(key, JSON.stringify([...store.values])).catch(() => {});
}

export function toggleLocal(rawKey: string, value: string, on?: boolean) {
  // Per conference (T522): the demo's saved items never show in KGC 2027.
  const key = scopedKey(rawKey);
  const store = storeFor(key);
  const next = new Set(store.values);
  const want = on ?? !next.has(value);
  if (want) next.add(value);
  else next.delete(value);
  store.values = next;
  persist(key, store);
  store.listeners.forEach((l) => l());
}

export function useLocalSet(key: string): {
  values: Set<string>;
  has: (v: string) => boolean;
  toggle: (v: string, on?: boolean) => void;
} {
  const store = storeFor(scopedKey(key));
  const values = useSyncExternalStore(
    (l) => {
      store.listeners.add(l);
      return () => store.listeners.delete(l);
    },
    () => store.values,
    () => store.values,
  );
  const toggle = useCallback((v: string, on?: boolean) => toggleLocal(key, v, on), [key]);
  return { values, has: (v: string) => values.has(v), toggle };
}
