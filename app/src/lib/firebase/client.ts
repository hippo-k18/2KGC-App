import AsyncStorage from '@react-native-async-storage/async-storage';
import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth,
  getReactNativePersistence,
  initializeAuth,
  type Auth,
} from 'firebase/auth';
import {
  connectFirestoreEmulator,
  getFirestore,
  initializeFirestore,
  type Firestore,
} from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, type Functions } from 'firebase/functions';
import { connectStorageEmulator, getStorage, type FirebaseStorage } from 'firebase/storage';

import { assertWiring, type Conference } from '@/lib/conference/conference-core';
import { activeConference } from '@/lib/conference/conference';

/**
 * Firebase is initialised lazily. Nothing here runs at import time, so the app
 * still boots (and shows a useful error) when `.env.local` has not been filled
 * in yet, instead of crashing during the first render.
 *
 * These `EXPO_PUBLIC_*` values are compiled into the app bundle. That is
 * expected for Firebase — access control comes from Firestore security rules,
 * not from keeping the config secret.
 */

/**
 * Since T522 there are two Firebase apps, one per conference: KGC 2027 on the
 * default app and the Demo Conference on a named one. Each keeps its own auth
 * session (persisted under its app name), cache and listeners. Which one every
 * getter below returns is `activeConference()`, set by the conference picker.
 */

/**
 * Point the app at the local Firestore emulator instead of the real project.
 *
 * Set `EXPO_PUBLIC_USE_EMULATOR=1` in `.env.local` and the app reads the data
 * that `npm run seed` writes — 72 sessions, offline, free, no service-account
 * key and no Blaze plan. This is the normal way to develop screens; without it
 * every UI change needs production credentials and a seeded live database.
 *
 * `localhost` is wrong on a physical device: the phone resolves it to itself,
 * not to your Mac. Set `EXPO_PUBLIC_EMULATOR_HOST` to your machine's LAN address
 * when running in Expo Go on real hardware.
 */
const useEmulator = process.env.EXPO_PUBLIC_USE_EMULATOR === '1';
const emulatorHost = process.env.EXPO_PUBLIC_EMULATOR_HOST || 'localhost';

/**
 * The emulator ports, 8080 and 9099 unless set. Several agents share this Mac,
 * and a test run against the shared 8080/9099 emulator clobbers whatever the
 * others seeded, so a simulator build that needs its own data runs its own
 * emulator on other ports (`app/scripts/ios-shots.sh`).
 */
const firestorePort = Number(process.env.EXPO_PUBLIC_EMULATOR_FIRESTORE_PORT) || 8080;
const authPort = Number(process.env.EXPO_PUBLIC_EMULATOR_AUTH_PORT) || 9099;
const storagePort = Number(process.env.EXPO_PUBLIC_EMULATOR_STORAGE_PORT) || 9199;

/**
 * Optional full `https://` origins for the emulators, used instead of
 * `EXPO_PUBLIC_EMULATOR_HOST` when set.
 *
 * A LAN address only works for a device on the same wifi. To demo to someone in
 * another country the emulators have to be reachable over the public internet,
 * which in practice means an HTTPS reverse tunnel — one per emulator, with
 * cloudflared or equivalent. Those terminate TLS on 443, so the
 * host:port form cannot express them — hence a whole origin, and hence the
 * separate Firestore path below, because `connectFirestoreEmulator` hard-codes
 * `ssl: false` for every host except Cloud Workstations.
 *
 * Each emulator needs its own variable: a quick tunnel is one process per local
 * port, so Auth and Firestore land on unrelated hostnames.
 */
const authEmulatorUrl = process.env.EXPO_PUBLIC_EMULATOR_AUTH_URL || '';
const firestoreEmulatorUrl = process.env.EXPO_PUBLIC_EMULATOR_FIRESTORE_URL || '';

/**
 * True once the Firebase project details are present.
 *
 * The emulator does not check credentials, so a placeholder config is enough to
 * work against it — which means UI work can start before the real project is
 * provisioned.
 */
export function isFirebaseConfigured() {
  const { config } = activeConference();
  return useEmulator || Boolean(config.apiKey && config.projectId && config.appId);
}

function appFor(conference: Conference): FirebaseApp {
  const existing = getApps().find((a) => a.name === conference.appName);
  const app =
    existing ??
    (() => {
      if (!useEmulator && !(conference.config.apiKey && conference.config.projectId && conference.config.appId)) {
        throw new Error(
          'Missing Firebase config. Copy .env.example to .env.local, fill in the ' +
            'EXPO_PUBLIC_FIREBASE_* values, then restart with `npx expo start -c`.',
        );
      }
      const options = { ...conference.config };
      // `[DEFAULT]` is what initializeApp names an app given no name, and live
      // keeps it so sessions persisted by earlier builds still sign in.
      return conference.appName === '[DEFAULT]' ? initializeApp(options) : initializeApp(options, conference.appName);
    })();
  // Every app handed out is checked against its conference: a demo uid can
  // never reach the live project, and live sign-in never uses the demo app.
  assertWiring(conference, app.name, app.options.projectId ?? '');
  return app;
}

function firebaseApp(): FirebaseApp {
  return appFor(activeConference());
}


export function getFirebaseApp(): FirebaseApp {
  return firebaseApp();
}

/**
 * `initializeAuth` is used rather than `getAuth` so sessions persist to
 * AsyncStorage — without it the user is signed out every time the app restarts.
 * It throws if called twice, which Fast Refresh will do, hence the fallback.
 */
export function getFirebaseAuth(conference: Conference = activeConference()): Auth {
  const app = appFor(conference);
  latchApp = app.name;
  let auth: Auth;
  try {
    auth = initializeAuth(app, {
      persistence: getReactNativePersistence(AsyncStorage),
    });
  } catch {
    auth = getAuth(app);
  }
  // Same Fast Refresh hazard as Firestore below — see `emulatorState`.
  if (useEmulator && !emulatorState.__kgcAuthEmulator) {
    try {
      connectAuthEmulator(auth, authEmulatorUrl || `http://${emulatorHost}:${authPort}`, {
        disableWarnings: true,
      });
      emulatorState.__kgcAuthEmulator = true;
    } catch (e) {
      // Deliberately not latching on failure. See the note on `emulatorState`.
      console.warn('[firebase] auth emulator connect failed:', (e as Error).message);
    }
  }
  return auth;
}

/**
 * Emulator connection state, parked on `globalThis` rather than in a module
 * variable.
 *
 * `connectFirestoreEmulator` throws "Firestore has already been started" if it
 * runs after the instance has issued a request. Fast Refresh re-evaluates this
 * module while the Firebase app — and its Firestore instance — survive, so a
 * module-level boolean resets to `false` and the second call crashes the app on
 * the next save. `globalThis` outlives the module.
 *
 * **The flag is set only after a connect succeeds.** Setting it first looks
 * equivalent and is not: if the connect throws, the latch is already on, every
 * later instance skips it, and the app silently talks to *production* with
 * `apiKey: 'emulator'`. That surfaces as `auth/network-request-failed` and then
 * as a blank screen, several navigations later, with nothing pointing at the
 * cause.
 */
/** The app the next latch read or write is about; each getter sets it first, synchronously. */
let latchApp = '[DEFAULT]';
const emulatorFlags = globalThis as typeof globalThis & { __kgcEmulatorLatches?: Set<string> };
/**
 * One latch per Firebase app (T522): each conference's app connects to the
 * emulator once. Read as `emulatorState.__kgcFirestoreEmulator` like before;
 * the name is the app the calling getter is working on.
 */
const latch = (kind: string) => {
  const set = (emulatorFlags.__kgcEmulatorLatches ??= new Set<string>());
  const key = () => `${kind}:${latchApp}`;
  return {
    get: () => set.has(key()),
    set: (v: boolean) => (v ? set.add(key()) : set.delete(key())),
  };
};
const latches = {
  __kgcFirestoreEmulator: latch('firestore'),
  __kgcAuthEmulator: latch('auth'),
  __kgcFunctionsEmulator: latch('functions'),
  __kgcStorageEmulator: latch('storage'),
};
const emulatorState = new Proxy({} as Record<keyof typeof latches, boolean>, {
  get: (_t, k: keyof typeof latches) => latches[k].get(),
  set: (_t, k: keyof typeof latches, v: boolean) => {
    latches[k].set(v);
    return true;
  },
});

/**
 * The callable endpoints — `requestOtp` and `verifyOtp`, and nothing else.
 *
 * ⚠️ The region is not a default worth leaving to the SDK's. `getFunctions`
 * falls back to `us-central1`, which is where `functions/src/runtime-options.ts`
 * pins every function, so the two agree today by coincidence of both being
 * right rather than by either one knowing about the other. Stated here so a
 * region change on the server side is a one-word change on this side instead of
 * a 404 on the sign-in screen that reads like the function is missing.
 *
 * ⚠️ NOT DEPLOYED at the time of writing. `firebase deploy` is refused on this
 * project with a `serviceusage` 403 (OWNER-ACTIONS.md §3), so against the live
 * project every call here fails and the sign-in screen says so plainly rather
 * than pretending a code went out. Against `EXPO_PUBLIC_USE_EMULATOR=1` the
 * functions emulator on :5001 serves them for real, which is where this path
 * has actually been exercised.
 */
const FUNCTIONS_REGION = 'us-central1';

export function getFirebaseFunctions(): Functions {
  const app = firebaseApp();
  latchApp = app.name;
  const functions = getFunctions(app, FUNCTIONS_REGION);
  // Same Fast Refresh latch as Auth and Firestore above, and set only after the
  // connect succeeds for the same reason: a latch set first would silently send
  // a sign-in request for a live email address to the production project.
  if (useEmulator && !emulatorState.__kgcFunctionsEmulator) {
    try {
      connectFunctionsEmulator(functions, emulatorHost, 5001);
      emulatorState.__kgcFunctionsEmulator = true;
      console.log(`[firebase] Functions emulator at ${emulatorHost}:5001`);
    } catch (e) {
      console.warn('[firebase] functions emulator connect failed:', (e as Error).message);
    }
  }
  return functions;
}

export function getDb(conference: Conference = activeConference()): Firestore {
  const app = appFor(conference);
  latchApp = app.name;

  /*
   * The tunnelled emulator cannot go through `connectFirestoreEmulator`: that
   * helper derives `ssl` from the host and only ever returns true for Cloud
   * Workstations, so an `https://` tunnel would be dialled as plain HTTP on port
   * 443 and every read would hang rather than fail. `initializeFirestore` takes
   * `ssl` directly.
   *
   * Long polling is forced because the default transport probes for WebChannel
   * streaming support first, and a reverse proxy that buffers the probe turns
   * that negotiation into a stall on first read — the same symptom as an
   * unreachable host, with none of the same cause.
   */
  if (useEmulator && firestoreEmulatorUrl && !emulatorState.__kgcFirestoreEmulator) {
    try {
      const store = initializeFirestore(app, {
        host: firestoreEmulatorUrl.replace(/^https?:\/\//, '').replace(/\/$/, ''),
        ssl: true,
        experimentalForceLongPolling: true,
      });
      emulatorState.__kgcFirestoreEmulator = true;
      console.log(`[firebase] Firestore emulator at ${firestoreEmulatorUrl}`);
      return store;
    } catch (e) {
      // Already initialised (Fast Refresh) — fall through and reuse it.
      console.warn('[firebase] Firestore tunnel connect skipped:', (e as Error).message);
    }
  }

  const store = getFirestore(app);
  if (useEmulator && !firestoreEmulatorUrl && !emulatorState.__kgcFirestoreEmulator) {
    try {
      connectFirestoreEmulator(store, emulatorHost, firestorePort);
      emulatorState.__kgcFirestoreEmulator = true;
      console.log(`[firebase] Firestore emulator at ${emulatorHost}:${firestorePort}`);
    } catch (e) {
      console.warn('[firebase] Firestore emulator connect failed:', (e as Error).message);
    }
  }
  return store;
}

/**
 * Storage, for the feedback screenshot (T481). Against the emulator it uses
 * the Storage emulator on `EXPO_PUBLIC_EMULATOR_STORAGE_PORT` (9199 unless
 * set), with the same latch as the others: without it an emulator build would
 * upload to the live bucket with an `emulator` API key.
 */
export function getFirebaseStorage(): FirebaseStorage {
  const app = firebaseApp();
  latchApp = app.name;
  const storage = getStorage(app);
  if (useEmulator && !emulatorState.__kgcStorageEmulator) {
    try {
      connectStorageEmulator(storage, emulatorHost, storagePort);
      emulatorState.__kgcStorageEmulator = true;
      console.log(`[firebase] Storage emulator at ${emulatorHost}:${storagePort}`);
    } catch (e) {
      console.warn('[firebase] storage emulator connect failed:', (e as Error).message);
    }
  }
  return storage;
}

/**
 * Where an emulator build fetches Storage files from, or null for a real
 * build. Profile photo URLs are stored in their production form
 * (`lib/photo/photo-core.ts`), so an emulator build points them back here to
 * show them.
 */
export function storageEmulatorOrigin(): string | null {
  return useEmulator ? `http://${emulatorHost}:${storagePort}` : null;
}

/**
 * The Firestore REST origin for a project's public documents: the emulator's
 * when this is an emulator build. Used by the conference picker to read the
 * live kill switch without starting the live Firebase app.
 */
export function firestoreRestOrigin(): string {
  if (!useEmulator) return 'https://firestore.googleapis.com';
  return (firestoreEmulatorUrl || `http://${emulatorHost}:${firestorePort}`).replace(/\/$/, '');
}
