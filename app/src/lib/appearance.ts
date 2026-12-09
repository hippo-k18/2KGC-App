import { useSyncExternalStore } from 'react';
import { Appearance, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Light, dark or the phone's setting. Light is the default (T480: the owner
 * wants the app light unless someone chooses otherwise), kept on this device
 * only.
 *
 * `Appearance.setColorScheme` overrides the scheme for the whole app, native
 * tab bar, status bar and alerts included, so `useColorScheme()` and every
 * `useTheme()` follow it with no further work.
 */
export type AppearanceChoice = 'light' | 'dark' | 'system';

const KEY = 'kgc.appearance';
let choice: AppearanceChoice = 'light';
const listeners = new Set<() => void>();

function apply(next: AppearanceChoice) {
  if (Platform.OS === 'web') return;
  Appearance.setColorScheme(next === 'system' ? 'unspecified' : next);
}

/** Called once at startup, before the first render. */
export function initAppearance() {
  apply(choice);
  AsyncStorage.getItem(KEY)
    .then((raw) => {
      if (raw === 'light' || raw === 'dark' || raw === 'system') {
        choice = raw;
        apply(raw);
        listeners.forEach((l) => l());
      }
    })
    .catch(() => {});
}

export function setAppearance(next: AppearanceChoice) {
  choice = next;
  apply(next);
  listeners.forEach((l) => l());
  AsyncStorage.setItem(KEY, next).catch(() => {});
}

export function useAppearance(): AppearanceChoice {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => choice,
  );
}
