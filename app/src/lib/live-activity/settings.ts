import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Me › Settings › "Live updates on Lock Screen" (T528). On by default, kept on
 * this device only, and shared by both conferences: it is about this phone's
 * Lock Screen, not about an account.
 */
const KEY = 'kgc.live-activity.enabled';
let enabled = true;
let loaded: Promise<boolean> | null = null;
const listeners = new Set<() => void>();

/** The stored choice, read once. */
export function loadLiveActivityEnabled(): Promise<boolean> {
  loaded ??= AsyncStorage.getItem(KEY)
    .then((raw) => {
      if (raw === '0' || raw === '1') {
        enabled = raw === '1';
        listeners.forEach((l) => l());
      }
      return enabled;
    })
    .catch(() => enabled);
  return loaded;
}

export function setLiveActivityEnabled(next: boolean) {
  enabled = next;
  loaded = Promise.resolve(next);
  listeners.forEach((l) => l());
  AsyncStorage.setItem(KEY, next ? '1' : '0').catch(() => {});
}

export function useLiveActivityEnabled(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      void loadLiveActivityEnabled();
      return () => listeners.delete(l);
    },
    () => enabled,
  );
}
