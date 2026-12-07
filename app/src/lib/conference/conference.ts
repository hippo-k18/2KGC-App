import {
  assertWiring,
  buildConferences,
  scopedStorageKey,
  type Conference,
  type ConferenceId,
} from '@/lib/conference/conference-core';

/**
 * Which conference this run of the app is pointed at (T522).
 *
 * One module-level value, set by `ConferenceGate` before it renders anything
 * that touches Firebase, and read by `lib/firebase/client.ts` every time it
 * hands out an app. Switching conference unmounts the whole tree under the
 * gate first, so no listener of the old conference outlives the switch.
 */

// Expo inlines `process.env.EXPO_PUBLIC_*` only when each one is written out
// literally, so the env object is spelled out rather than passed whole.
const ENV = {
  EXPO_PUBLIC_FIREBASE_API_KEY: process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
  EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
  EXPO_PUBLIC_FIREBASE_PROJECT_ID: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
  EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET,
  EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  EXPO_PUBLIC_FIREBASE_APP_ID: process.env.EXPO_PUBLIC_FIREBASE_APP_ID,
  EXPO_PUBLIC_DEMO_FIREBASE_API_KEY: process.env.EXPO_PUBLIC_DEMO_FIREBASE_API_KEY,
  EXPO_PUBLIC_DEMO_FIREBASE_AUTH_DOMAIN: process.env.EXPO_PUBLIC_DEMO_FIREBASE_AUTH_DOMAIN,
  EXPO_PUBLIC_DEMO_FIREBASE_PROJECT_ID: process.env.EXPO_PUBLIC_DEMO_FIREBASE_PROJECT_ID,
  EXPO_PUBLIC_DEMO_FIREBASE_STORAGE_BUCKET: process.env.EXPO_PUBLIC_DEMO_FIREBASE_STORAGE_BUCKET,
  EXPO_PUBLIC_DEMO_FIREBASE_MESSAGING_SENDER_ID: process.env.EXPO_PUBLIC_DEMO_FIREBASE_MESSAGING_SENDER_ID,
  EXPO_PUBLIC_DEMO_FIREBASE_APP_ID: process.env.EXPO_PUBLIC_DEMO_FIREBASE_APP_ID,
};

let conferences: Record<ConferenceId, Conference> | null = null;

export function allConferences(): Record<ConferenceId, Conference> {
  if (!conferences) conferences = buildConferences(ENV, process.env.EXPO_PUBLIC_USE_EMULATOR === '1');
  return conferences;
}

const state = globalThis as typeof globalThis & {
  __kgcConference?: ConferenceId;
};

/** The conference every Firebase call goes to. KGC 2027 until the gate says otherwise. */
export function activeConference(): Conference {
  const c = allConferences()[state.__kgcConference ?? 'kgc-2027'];
  assertWiring(c);
  return c;
}

export function setActiveConference(id: ConferenceId): void {
  state.__kgcConference = id;
}

export function isDemoConference(): boolean {
  return activeConference().id === 'demo';
}

/** A device storage key scoped to the active conference. Live keys are unchanged. */
export function scopedKey(key: string): string {
  return scopedStorageKey(activeConference(), key);
}
