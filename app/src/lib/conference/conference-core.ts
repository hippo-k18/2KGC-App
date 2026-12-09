import {
  DEMO_ACCOUNT_DELETE_PATH,
  DEMO_AUTH_PATH,
  DEMO_CONFERENCE_NAME,
  DEMO_PROJECT_ID,
  LIVE_ACCOUNT_DELETE_PATH,
  LIVE_AUTH_PATH,
  LIVE_CONFERENCE_NAME,
  LIVE_PROJECT_ID,
} from '@kgc/shared';

/**
 * The two conferences one build can open (T522): KGC 2027 on the live
 * project, and the Demo Conference on its own project, `kgc-demo-event`.
 *
 * Pure, so the rules that keep them apart are tested without Firebase:
 *
 * - each conference has its own named Firebase app, so its auth session
 *   (persisted under the app name), Firestore cache and listeners are its own;
 * - the live slot can never hold the demo project and the demo slot can never
 *   hold the live one, whatever the build's env says;
 * - sign-in and account deletion go to the conference's own www paths;
 * - device storage keys of the demo are prefixed, so a uid that exists in both
 *   projects (the derived uid is the same for one email) cannot share a cached
 *   badge or a "seen" mark.
 */

export type ConferenceId = 'kgc-2027' | 'demo';

export const CONFERENCE_IDS: readonly ConferenceId[] = ['kgc-2027', 'demo'];

export interface FirebaseWebConfig {
  apiKey?: string;
  authDomain?: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
}

export interface Conference {
  id: ConferenceId;
  name: string;
  /** The Firebase app name. Live keeps `[DEFAULT]`, so existing sessions survive the update. */
  appName: string;
  config: FirebaseWebConfig;
  /** Base path of the sign-in endpoints on www. */
  authPath: string;
  accountDeletePath: string;
  /** Prefix for device storage keys. Empty for live, so live keys are unchanged. */
  storagePrefix: string;
}

export const LIVE_APP_NAME = '[DEFAULT]';
export const DEMO_APP_NAME = 'kgc-demo';

/**
 * The demo project's web config. Public values, like every Firebase web
 * config: access is decided by the demo project's rules. Bundled so the picker
 * works in every build; `EXPO_PUBLIC_DEMO_FIREBASE_*` overrides it.
 */
export const DEMO_WEB_CONFIG: FirebaseWebConfig = {
  apiKey: 'AIzaSyBISmygBy8r52dbnK5cGFVsL0UAy4fpHQE',
  authDomain: 'kgc-demo-event.firebaseapp.com',
  projectId: DEMO_PROJECT_ID,
  storageBucket: 'kgc-demo-event.firebasestorage.app',
  messagingSenderId: '353343181887',
  appId: '1:353343181887:web:24f7d3bf62c0917225948a',
};

type Env = Record<string, string | undefined>;

const pick = (env: Env, name: string) => {
  const v = (env[name] ?? '').trim();
  return v || undefined;
};

/** Build both conferences from the build's env. Throws on any cross-wiring. */
export function buildConferences(env: Env, useEmulator: boolean): Record<ConferenceId, Conference> {
  const liveProject = pick(env, 'EXPO_PUBLIC_FIREBASE_PROJECT_ID') ?? LIVE_PROJECT_ID;
  const live: Conference = {
    id: 'kgc-2027',
    name: LIVE_CONFERENCE_NAME,
    appName: LIVE_APP_NAME,
    config: {
      apiKey: pick(env, 'EXPO_PUBLIC_FIREBASE_API_KEY') ?? (useEmulator ? 'emulator' : undefined),
      authDomain: pick(env, 'EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN'),
      projectId: liveProject,
      storageBucket:
        pick(env, 'EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET') ??
        (useEmulator ? `${liveProject}.appspot.com` : undefined),
      messagingSenderId: pick(env, 'EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID'),
      appId: pick(env, 'EXPO_PUBLIC_FIREBASE_APP_ID') ?? (useEmulator ? 'emulator' : undefined),
    },
    authPath: LIVE_AUTH_PATH,
    accountDeletePath: LIVE_ACCOUNT_DELETE_PATH,
    storagePrefix: '',
  };

  const demoProject = pick(env, 'EXPO_PUBLIC_DEMO_FIREBASE_PROJECT_ID') ?? DEMO_WEB_CONFIG.projectId;
  const demo: Conference = {
    id: 'demo',
    name: DEMO_CONFERENCE_NAME,
    appName: DEMO_APP_NAME,
    config: {
      apiKey: pick(env, 'EXPO_PUBLIC_DEMO_FIREBASE_API_KEY') ?? DEMO_WEB_CONFIG.apiKey,
      authDomain: pick(env, 'EXPO_PUBLIC_DEMO_FIREBASE_AUTH_DOMAIN') ?? DEMO_WEB_CONFIG.authDomain,
      projectId: demoProject,
      storageBucket: pick(env, 'EXPO_PUBLIC_DEMO_FIREBASE_STORAGE_BUCKET') ?? DEMO_WEB_CONFIG.storageBucket,
      messagingSenderId:
        pick(env, 'EXPO_PUBLIC_DEMO_FIREBASE_MESSAGING_SENDER_ID') ?? DEMO_WEB_CONFIG.messagingSenderId,
      appId: pick(env, 'EXPO_PUBLIC_DEMO_FIREBASE_APP_ID') ?? DEMO_WEB_CONFIG.appId,
    },
    authPath: DEMO_AUTH_PATH,
    accountDeletePath: DEMO_ACCOUNT_DELETE_PATH,
    storagePrefix: 'demo:',
  };

  assertWiring(live);
  assertWiring(demo);
  return { 'kgc-2027': live, demo };
}

/**
 * The one invariant, checked when the conferences are built and again on every
 * Firebase app the client hands out: each conference's app, project, auth
 * path and storage prefix all belong to that conference.
 */
export function assertWiring(c: Conference, appName = c.appName, projectId = c.config.projectId): void {
  const fail = (why: string) => {
    throw new Error(`Conference wiring refused (${c.id}): ${why}`);
  };
  if (c.id === 'kgc-2027') {
    if (projectId === DEMO_PROJECT_ID) fail('KGC 2027 points at the demo project.');
    if (appName !== LIVE_APP_NAME) fail(`KGC 2027 must use the default app, not ${appName}.`);
    if (c.authPath !== LIVE_AUTH_PATH || c.accountDeletePath !== LIVE_ACCOUNT_DELETE_PATH) {
      fail('KGC 2027 must use the live sign-in endpoints.');
    }
    if (c.storagePrefix !== '') fail('KGC 2027 storage keys are not prefixed.');
  } else if (c.id === 'demo') {
    if (projectId !== DEMO_PROJECT_ID) fail(`the demo must point at ${DEMO_PROJECT_ID}, not ${projectId}.`);
    if (appName !== DEMO_APP_NAME) fail(`the demo must use the ${DEMO_APP_NAME} app, not ${appName}.`);
    if (c.authPath !== DEMO_AUTH_PATH || c.accountDeletePath !== DEMO_ACCOUNT_DELETE_PATH) {
      fail('the demo must use the demo sign-in endpoints.');
    }
    if (!c.storagePrefix) fail('demo storage keys must be prefixed.');
  } else {
    fail('unknown conference.');
  }
}

/** A device storage key for the active conference. Live keys stay exactly as they were. */
export function scopedStorageKey(c: Pick<Conference, 'storagePrefix'>, key: string): string {
  return `${c.storagePrefix}${key}`;
}

/** Device storage key that remembers the picker's choice. Not scoped: it chooses the scope. */
export const CONFERENCE_CHOICE_KEY = 'kgc.conference.v1';

export function parseConferenceChoice(raw: unknown): ConferenceId | null {
  return raw === 'kgc-2027' || raw === 'demo' ? raw : null;
}

/** The cards the picker shows, given the live kill switch. */
export function pickerCards(hideDemo: boolean): ConferenceId[] {
  return hideDemo ? ['kgc-2027'] : ['kgc-2027', 'demo'];
}

/**
 * A stored choice of the demo becomes KGC 2027 once the demo is hidden (T524
 * finding 3): the kill switch moves people in it to the one conference left,
 * and the gate stores that, so the demo is not reopened from memory when the
 * switch is turned off again.
 */
export function effectiveChoice(stored: ConferenceId | null, hideDemo: boolean): ConferenceId | null {
  if (stored === 'demo' && hideDemo) return 'kgc-2027';
  return stored;
}

/** `settings/branding` from the live project: is the Demo Conference card hidden? */
export function demoHiddenFromBranding(doc: unknown): boolean {
  if (!doc || typeof doc !== 'object') return false;
  const d = doc as { values?: Record<string, unknown> };
  return d.values?.hideDemoConference === true;
}

/** The same flag from a Firestore REST document (the picker reads it signed out, over REST). */
export function demoHiddenFromRest(json: unknown): boolean {
  const fields = (json as { fields?: Record<string, unknown> } | null)?.fields;
  const values = (
    fields?.values as { mapValue?: { fields?: Record<string, { booleanValue?: unknown }> } } | undefined
  )?.mapValue?.fields;
  return values?.hideDemoConference?.booleanValue === true;
}

/*
 * The entry order (T522 addendum 2): sign in to the KGC account, then on the
 * first run the profile and a short tutorial, then the picker, then the
 * chosen conference. The KGC account is the live project's Auth.
 */

/**
 * Which conference tree to mount, and whether it is the entry (sign-in,
 * first-run steps, picker) rather than a chosen conference. Signed out of the
 * KGC account means the entry, whatever was remembered: nothing opens without
 * that one sign-in.
 */
export function entryState(input: { liveSignedIn: boolean; choice: ConferenceId | null }): {
  entry: boolean;
  tree: ConferenceId;
} {
  if (!input.liveSignedIn || !input.choice) return { entry: true, tree: 'kgc-2027' };
  return { entry: false, tree: input.choice };
}

/** What the entry shows once the sign-in screen is behind the person. */
export type EntryStep = 'wait' | 'app' | 'tutorial' | 'picker';

/**
 * Signed out, or still on the temporary password or the profile setup: the
 * app's own screens ('app'). Then the tutorial once, then the picker.
 * `welcome` and `tutorialSeen` are undefined while they load.
 */
export function entryStep(input: {
  signedIn: boolean;
  mustChange: boolean;
  welcome: boolean | undefined;
  tutorialSeen: boolean | undefined;
}): EntryStep {
  if (!input.signedIn || input.mustChange) return 'app';
  if (input.welcome === undefined) return 'wait';
  if (input.welcome) return 'app';
  if (input.tutorialSeen === undefined) return 'wait';
  return input.tutorialSeen ? 'picker' : 'tutorial';
}

/** Per person on this phone, not per conference: the tutorial is about the app. */
export const tutorialStorageKey = (uid: string) => `kgc.tutorial.seen.${uid}`;

/**
 * What the root draws, decided before any conference screen renders (T539).
 *
 * Build 8 drew the conference stack as soon as the KGC account was signed in,
 * so on a first sign-in Home showed behind the profile sheet as it faded in,
 * and then the tutorial replaced it: "it flashes the conference home page and
 * then the tutorial". Now nothing of a conference renders until the entry is
 * decided:
 *
 * - 'splash': the native splash stays up (auth, the first-run flags or the
 *   tutorial flag are still loading);
 * - 'welcome': the first-run profile sheet over a plain branded screen, no
 *   stack under it;
 * - 'tutorial' and 'picker': as before;
 * - 'app': the stack (sign-in, the temporary password, or the chosen
 *   conference).
 *
 * `waitTimedOut` caps the wait for the first-run flag (T531 finding 3: an
 * account with no profile document waited forever on a blank screen); after
 * it the welcome is skipped rather than held.
 */
export type RootView = 'splash' | 'welcome' | 'tutorial' | 'picker' | 'app';

export function rootView(input: {
  authLoading: boolean;
  authTimedOut: boolean;
  entry: boolean;
  signedIn: boolean;
  /** Confirmed by the server: undefined while the profile loads. */
  mustChange: boolean | undefined;
  welcome: boolean | undefined;
  tutorialSeen: boolean | undefined;
  waitTimedOut: boolean;
}): RootView {
  if (input.authLoading && !input.authTimedOut) return 'splash';
  if (!input.entry) return 'app';
  // Signed in with the password state still unknown: hold rather than show
  // the picker or the stack, either of which a temporary password replaces.
  if (input.signedIn && input.mustChange === undefined && !input.waitTimedOut) return 'splash';
  const welcome = input.welcome === undefined && input.waitTimedOut ? false : input.welcome;
  const step = entryStep({
    signedIn: input.signedIn,
    mustChange: input.mustChange === true,
    welcome,
    tutorialSeen: input.tutorialSeen,
  });
  if (step === 'wait') return 'splash';
  if (step === 'app') {
    if (input.signedIn && input.mustChange === false && welcome === true) return 'welcome';
    return 'app';
  }
  return step;
}
