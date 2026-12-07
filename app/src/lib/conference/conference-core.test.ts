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
  LIVE_APP_NAME,
  parseConferenceChoice,
  pickerCards,
  scopedStorageKey,
} from './conference-core';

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

  it('sends a remembered demo choice back to the picker once the demo is hidden', () => {
    expect(effectiveChoice('demo', true)).toBeNull();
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
