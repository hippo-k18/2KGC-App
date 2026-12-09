import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';

import { DEMO_PROJECT_ID, LIVE_PROJECT_ID } from '@kgc/shared';

import {
  assertWiring,
  buildConferences,
  demoHiddenFromBranding,
  demoHiddenFromRest,
  DEMO_APP_NAME,
  effectiveChoice,
  entryState,
  entryStep,
  LIVE_APP_NAME,
  parseConferenceChoice,
  pickerCards,
  scopedStorageKey,
  tutorialStorageKey,
  rootView,
} from './conference-core';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { conferenceEnvProblems, assertConferenceEnv } = require('../../../config-guard.js') as {
  conferenceEnvProblems: (env: Record<string, string>) => string[];
  assertConferenceEnv: (env: Record<string, string>) => void;
};

const LIVE_ENV = {
  EXPO_PUBLIC_FIREBASE_API_KEY: 'live-key',
  EXPO_PUBLIC_FIREBASE_PROJECT_ID: LIVE_PROJECT_ID,
  EXPO_PUBLIC_FIREBASE_APP_ID: 'live-app',
};

describe('buildConferences', () => {
  it('wires KGC 2027 to the live project on the default app and the live endpoints', () => {
    const { 'kgc-2027': live } = buildConferences(LIVE_ENV, false);
    expect(live.config.projectId).toBe(LIVE_PROJECT_ID);
    expect(live.appName).toBe(LIVE_APP_NAME);
    expect(live.authPath).toBe('/api/auth');
    expect(live.accountDeletePath).toBe('/api/account/delete');
    expect(live.storagePrefix).toBe('');
  });

  it('wires the demo to kgc-demo-event on its own named app and the demo endpoints', () => {
    const { demo } = buildConferences(LIVE_ENV, false);
    expect(demo.config.projectId).toBe(DEMO_PROJECT_ID);
    expect(demo.appName).toBe(DEMO_APP_NAME);
    expect(demo.appName).not.toBe(LIVE_APP_NAME);
    expect(demo.authPath).toBe('/api/demo/auth');
    expect(demo.accountDeletePath).toBe('/api/demo/account/delete');
    expect(demo.config.apiKey).not.toBe('live-key');
  });

  it('never lets the live env leak into the demo config', () => {
    const { demo } = buildConferences(LIVE_ENV, false);
    expect(Object.values(demo.config)).not.toContain('live-app');
    expect(Object.values(demo.config)).not.toContain(LIVE_PROJECT_ID);
  });

  it('refuses a build whose live slot holds the demo project', () => {
    expect(() =>
      buildConferences({ ...LIVE_ENV, EXPO_PUBLIC_FIREBASE_PROJECT_ID: DEMO_PROJECT_ID }, false),
    ).toThrow(/KGC 2027 points at the demo project/);
  });

  it('refuses a build whose demo slot holds the live project (or any other)', () => {
    expect(() =>
      buildConferences({ ...LIVE_ENV, EXPO_PUBLIC_DEMO_FIREBASE_PROJECT_ID: LIVE_PROJECT_ID }, false),
    ).toThrow(/demo must point at kgc-demo-event/);
    expect(() =>
      buildConferences({ ...LIVE_ENV, EXPO_PUBLIC_DEMO_FIREBASE_PROJECT_ID: 'someone-else' }, false),
    ).toThrow();
  });

  it('falls back to the live id for an emulator build with no env, never to the demo', () => {
    const { 'kgc-2027': live } = buildConferences({}, true);
    expect(live.config.projectId).toBe(LIVE_PROJECT_ID);
  });
});

describe('assertWiring (checked on every Firebase app the client hands out)', () => {
  const both = buildConferences(LIVE_ENV, false);

  it('accepts each conference on its own app and project', () => {
    expect(() => assertWiring(both['kgc-2027'], '[DEFAULT]', LIVE_PROJECT_ID)).not.toThrow();
    expect(() => assertWiring(both.demo, DEMO_APP_NAME, DEMO_PROJECT_ID)).not.toThrow();
  });

  it('refuses a demo session on the live app or project', () => {
    expect(() => assertWiring(both.demo, '[DEFAULT]', DEMO_PROJECT_ID)).toThrow();
    expect(() => assertWiring(both.demo, DEMO_APP_NAME, LIVE_PROJECT_ID)).toThrow();
  });

  it('refuses live sign-in through the demo app or project', () => {
    expect(() => assertWiring(both['kgc-2027'], DEMO_APP_NAME, LIVE_PROJECT_ID)).toThrow();
    expect(() => assertWiring(both['kgc-2027'], '[DEFAULT]', DEMO_PROJECT_ID)).toThrow();
  });

  it('refuses swapped endpoints', () => {
    expect(() => assertWiring({ ...both.demo, authPath: '/api/auth' })).toThrow();
    expect(() => assertWiring({ ...both['kgc-2027'], authPath: '/api/demo/auth' })).toThrow();
    expect(() => assertWiring({ ...both.demo, accountDeletePath: '/api/account/delete' })).toThrow();
  });
});

describe('device storage', () => {
  const both = buildConferences(LIVE_ENV, false);
  it('keeps live keys exactly as they were and prefixes the demo ones', () => {
    expect(scopedStorageKey(both['kgc-2027'], 'kgc.badge.v2.u1')).toBe('kgc.badge.v2.u1');
    expect(scopedStorageKey(both.demo, 'kgc.badge.v2.u1')).toBe('demo:kgc.badge.v2.u1');
  });
});

describe('picker and kill switch', () => {
  it('parses only known choices', () => {
    expect(parseConferenceChoice('demo')).toBe('demo');
    expect(parseConferenceChoice('kgc-2027')).toBe('kgc-2027');
    expect(parseConferenceChoice('live')).toBeNull();
    expect(parseConferenceChoice(null)).toBeNull();
  });

  it('shows both cards by default and only KGC 2027 when hidden', () => {
    expect(pickerCards(false)).toEqual(['kgc-2027', 'demo']);
    expect(pickerCards(true)).toEqual(['kgc-2027']);
  });

  it('moves a remembered demo choice to KGC 2027 once the demo is hidden', () => {
    expect(effectiveChoice('demo', true)).toBe('kgc-2027');
    expect(effectiveChoice('demo', false)).toBe('demo');
    expect(effectiveChoice('kgc-2027', true)).toBe('kgc-2027');
  });

  it('reads the flag from settings/branding, defaulting to shown', () => {
    expect(demoHiddenFromBranding({ values: { hideDemoConference: true } })).toBe(true);
    expect(demoHiddenFromBranding({ values: { hideDemoConference: 'yes' } })).toBe(false);
    expect(demoHiddenFromBranding(undefined)).toBe(false);
    expect(
      demoHiddenFromRest({
        fields: {
          values: {
            mapValue: {
              fields: { hideDemoConference: { booleanValue: true } },
            },
          },
        },
      }),
    ).toBe(true);
    expect(demoHiddenFromRest({ fields: {} })).toBe(false);
    expect(demoHiddenFromRest(null)).toBe(false);
  });
});

describe('app.config.js guard', () => {
  it('passes the normal env and an empty one', () => {
    expect(conferenceEnvProblems(LIVE_ENV)).toEqual([]);
    expect(conferenceEnvProblems({})).toEqual([]);
  });

  it('refuses a production build pointed at the demo project', () => {
    expect(() =>
      assertConferenceEnv({
        ...LIVE_ENV,
        EXPO_PUBLIC_FIREBASE_PROJECT_ID: DEMO_PROJECT_ID,
      }),
    ).toThrow(/Refusing to build/);
  });

  it('refuses a demo slot pointed at live', () => {
    expect(() =>
      assertConferenceEnv({
        EXPO_PUBLIC_DEMO_FIREBASE_PROJECT_ID: LIVE_PROJECT_ID,
      }),
    ).toThrow();
  });
});

describe('entry order (addendum 2): KGC account, first-run steps, picker, conference', () => {
  it('signed out of the KGC account is always the entry, on the KGC tree, whatever was remembered', () => {
    expect(entryState({ liveSignedIn: false, choice: null })).toEqual({ entry: true, tree: 'kgc-2027' });
    expect(entryState({ liveSignedIn: false, choice: 'demo' })).toEqual({ entry: true, tree: 'kgc-2027' });
    expect(entryState({ liveSignedIn: false, choice: 'kgc-2027' })).toEqual({ entry: true, tree: 'kgc-2027' });
  });

  it('signed in with no choice is the entry; with a remembered choice it opens straight there', () => {
    expect(entryState({ liveSignedIn: true, choice: null })).toEqual({ entry: true, tree: 'kgc-2027' });
    expect(entryState({ liveSignedIn: true, choice: 'demo' })).toEqual({ entry: false, tree: 'demo' });
    expect(entryState({ liveSignedIn: true, choice: 'kgc-2027' })).toEqual({ entry: false, tree: 'kgc-2027' });
  });

  const base = { signedIn: true, mustChange: false, welcome: false, tutorialSeen: true };
  it('sign-in, then the temporary password, then the profile, are the app own screens', () => {
    expect(entryStep({ ...base, signedIn: false })).toBe('app');
    expect(entryStep({ ...base, mustChange: true, welcome: true, tutorialSeen: false })).toBe('app');
    expect(entryStep({ ...base, welcome: true, tutorialSeen: false })).toBe('app');
  });

  it('then the tutorial once, then the picker', () => {
    expect(entryStep({ ...base, tutorialSeen: false })).toBe('tutorial');
    expect(entryStep(base)).toBe('picker');
  });

  it('waits rather than flashing a step while an answer loads', () => {
    expect(entryStep({ ...base, welcome: undefined })).toBe('wait');
    expect(entryStep({ ...base, tutorialSeen: undefined })).toBe('wait');
  });

  it('the tutorial flag is per person, not per conference', () => {
    expect(tutorialStorageKey('u1')).toBe('kgc.tutorial.seen.u1');
    expect(tutorialStorageKey('u1')).not.toBe(tutorialStorageKey('u2'));
  });
});

describe('the demo is entered with the KGC account, one way', () => {
  const src = readFileSync(path.join(__dirname, 'demo-entry.ts'), 'utf8');
  it('posts only to the demo exchange route and signs in only to the demo app', () => {
    expect(src).toContain('${DEMO_AUTH_PATH}/exchange');
    expect(src).not.toMatch(/LIVE_AUTH_PATH|\/api\/auth\//);
    expect(src).toMatch(/signInWithCustomToken\(getFirebaseAuth\(conferences\.demo\)/);
    expect(src.match(/signInWithCustomToken\(/g)).toHaveLength(1);
  });
  it('sends only the address (inside the ID token) and the typed name, title and company', () => {
    expect(src).toMatch(/profile = my \? \{ name: my\.name, title: my\.title \?\? '', company: my\.company \?\? '' \}/);
  });
});

describe('rootView: no conference screen before the entry is decided (T539)', () => {
  const base = {
    authLoading: false,
    authTimedOut: false,
    entry: true,
    signedIn: true,
    mustChange: false as boolean | undefined,
    welcome: false as boolean | undefined,
    tutorialSeen: true as boolean | undefined,
    waitTimedOut: false,
  };

  it('holds the splash while auth loads', () => {
    expect(rootView({ ...base, authLoading: true })).toBe('splash');
    expect(rootView({ ...base, authLoading: true, authTimedOut: true })).toBe('picker');
  });

  it('first sign-in: splash, then the welcome on its own, then the tutorial, never the stack', () => {
    const seen: string[] = [];
    // Just signed in: profile, flags still loading.
    seen.push(rootView({ ...base, mustChange: undefined, welcome: undefined, tutorialSeen: undefined }));
    // Profile loaded, welcome needed.
    seen.push(rootView({ ...base, welcome: true, tutorialSeen: undefined }));
    seen.push(rootView({ ...base, welcome: true, tutorialSeen: false }));
    // Welcome done, tutorial flag read.
    seen.push(rootView({ ...base, welcome: false, tutorialSeen: undefined }));
    seen.push(rootView({ ...base, welcome: false, tutorialSeen: false }));
    seen.push(rootView({ ...base, welcome: false, tutorialSeen: true }));
    expect(seen).toEqual(['splash', 'welcome', 'welcome', 'splash', 'tutorial', 'picker']);
    expect(seen).not.toContain('app');
  });

  it('signed in with the password flag unknown holds the splash, not Home', () => {
    expect(rootView({ ...base, mustChange: undefined, welcome: false })).toBe('splash');
  });

  it('a temporary password goes to the stack (its form), never the welcome', () => {
    expect(rootView({ ...base, mustChange: true, welcome: true })).toBe('app');
  });

  it('signed out shows the stack (sign-in)', () => {
    expect(rootView({ ...base, signedIn: false, mustChange: undefined, welcome: undefined, tutorialSeen: undefined })).toBe('app');
  });

  it('a returning launch with a remembered conference goes straight to the app', () => {
    expect(rootView({ ...base, entry: false, welcome: undefined, tutorialSeen: undefined })).toBe('app');
  });

  it('a returning launch with no remembered conference: splash, then the picker, never the stack', () => {
    expect(rootView({ ...base, tutorialSeen: undefined })).toBe('splash');
    expect(rootView({ ...base, tutorialSeen: true })).toBe('picker');
  });

  it('gives up waiting for a missing profile and skips the welcome (T531 finding 3)', () => {
    expect(rootView({ ...base, mustChange: undefined, welcome: undefined, tutorialSeen: true })).toBe('splash');
    expect(rootView({ ...base, mustChange: undefined, welcome: undefined, tutorialSeen: true, waitTimedOut: true })).toBe('picker');
  });
});
