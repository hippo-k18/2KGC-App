import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  EMPTY_SAMPLE_STATE,
  parseSampleState,
  storageKeyFor,
  type SampleLocalState,
} from '@/lib/data/sample-local-core';

/**
 * The on-device store behind `sample-local-core.ts` (T509): one per signed-in
 * account, loaded from AsyncStorage once and written through on every change.
 * Nothing here imports Firestore.
 *
 * The screens read the store of whoever is signed in (`setSampleLocalUser`,
 * called from the root layout); the write paths name the uid themselves.
 */
interface Store {
  state: SampleLocalState;
  loaded: Promise<void>;
  listeners: Set<() => void>;
}

const stores = new Map<string, Store>();
let currentUid: string | null = null;
const currentListeners = new Set<() => void>();

function storeFor(uid: string): Store {
  let s = stores.get(uid);
  if (!s) {
    const store: Store = { state: EMPTY_SAMPLE_STATE, listeners: new Set(), loaded: Promise.resolve() };
    store.loaded = AsyncStorage.getItem(storageKeyFor(uid))
      .then((raw) => {
        // Only if nothing was written before the read came back.
        if (store.state === EMPTY_SAMPLE_STATE) store.state = parseSampleState(raw);
      })
      .catch(() => {})
      .finally(() => store.listeners.forEach((l) => l()));
    stores.set(uid, store);
    s = store;
  }
  return s;
}

/** Which account's store the screens show. */
export function setSampleLocalUser(uid: string | null | undefined) {
  const next = uid ?? null;
  if (next === currentUid) return;
  currentUid = next;
  if (next) storeFor(next);
  currentListeners.forEach((l) => l());
}

/** Applies a change to `uid`'s store, after it has loaded, and saves it. */
export async function updateSampleLocal(
  uid: string,
  change: (state: SampleLocalState) => SampleLocalState,
): Promise<SampleLocalState> {
  const store = storeFor(uid);
  await store.loaded;
  const next = change(store.state);
  if (next !== store.state) {
    store.state = next;
    store.listeners.forEach((l) => l());
    await AsyncStorage.setItem(storageKeyFor(uid), JSON.stringify(next)).catch(() => {});
  }
  return next;
}

export function readSampleLocal(uid: string): SampleLocalState {
  return storeFor(uid).state;
}

function subscribe(listener: () => void) {
  currentListeners.add(listener);
  let attached: Store | null = null;
  const attach = () => {
    attached?.listeners.delete(listener);
    attached = currentUid ? storeFor(currentUid) : null;
    attached?.listeners.add(listener);
  };
  attach();
  const onUser = () => attach();
  currentListeners.add(onUser);
  return () => {
    currentListeners.delete(listener);
    currentListeners.delete(onUser);
    attached?.listeners.delete(listener);
  };
}

const snapshot = () => (currentUid ? storeFor(currentUid).state : EMPTY_SAMPLE_STATE);

/** The signed-in account's on-device sample activity, and its uid. */
export function useSampleLocal(): { state: SampleLocalState; uid: string | undefined } {
  const state = useSyncExternalStore(subscribe, snapshot, snapshot);
  return { state, uid: currentUid ?? undefined };
}
