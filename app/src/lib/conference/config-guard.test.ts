import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';

import { DEMO_WEB_CONFIG as DEMO_CONFIG } from './conference-core';

const DEMO_WEB_CONFIG = DEMO_CONFIG as Required<typeof DEMO_CONFIG>;

const require = createRequire(import.meta.url);
const guard = require('../../../config-guard.js') as {
  conferenceEnvProblems: (env: Record<string, string>) => string[];
  assertConferenceEnv: (env: Record<string, string>) => void;
  appIdSender: (appId: string) => string | null;
  DEMO_API_KEY: string;
  DEMO_APP_ID: string;
  DEMO_SENDER_ID: string;
};
const { conferenceEnvProblems, assertConferenceEnv, appIdSender } = guard;

const LIVE_ENV = {
  EXPO_PUBLIC_FIREBASE_API_KEY: 'AIzaLiveKeyNotTheDemoOne',
  EXPO_PUBLIC_FIREBASE_PROJECT_ID: 'kgc-conference-app-and-website',
  EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: '111111111111',
  EXPO_PUBLIC_FIREBASE_APP_ID: '1:111111111111:web:abcdef0123456789',
};

const EMULATOR_ENV = {
  EXPO_PUBLIC_FIREBASE_API_KEY: 'demo-key',
  EXPO_PUBLIC_FIREBASE_PROJECT_ID: 'demo-kgc-preview',
  EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: '000000000000',
  EXPO_PUBLIC_FIREBASE_APP_ID: '1:000000000000:web:preview',
  EXPO_PUBLIC_USE_EMULATOR: '1',
};

describe('config-guard keys and app ids', () => {
  it('keeps its demo copies equal to DEMO_WEB_CONFIG', () => {
    expect(guard.DEMO_API_KEY).toBe(DEMO_WEB_CONFIG.apiKey);
    expect(guard.DEMO_APP_ID).toBe(DEMO_WEB_CONFIG.appId);
    expect(guard.DEMO_SENDER_ID).toBe(DEMO_WEB_CONFIG.messagingSenderId);
  });

  it('passes a consistent live env, the emulator placeholders and an empty env', () => {
    expect(conferenceEnvProblems(LIVE_ENV)).toEqual([]);
    expect(conferenceEnvProblems(EMULATOR_ENV)).toEqual([]);
    expect(conferenceEnvProblems({})).toEqual([]);
  });

  it('passes demo overrides that repeat the bundled demo values', () => {
    expect(
      conferenceEnvProblems({
        ...LIVE_ENV,
        EXPO_PUBLIC_DEMO_FIREBASE_PROJECT_ID: DEMO_WEB_CONFIG.projectId,
        EXPO_PUBLIC_DEMO_FIREBASE_API_KEY: DEMO_WEB_CONFIG.apiKey,
        EXPO_PUBLIC_DEMO_FIREBASE_APP_ID: DEMO_WEB_CONFIG.appId,
        EXPO_PUBLIC_DEMO_FIREBASE_MESSAGING_SENDER_ID: DEMO_WEB_CONFIG.messagingSenderId,
      }),
    ).toEqual([]);
  });

  it('refuses a demo slot with the live key, app id or sender', () => {
    for (const [name, value] of [
      ['EXPO_PUBLIC_DEMO_FIREBASE_API_KEY', LIVE_ENV.EXPO_PUBLIC_FIREBASE_API_KEY],
      ['EXPO_PUBLIC_DEMO_FIREBASE_APP_ID', LIVE_ENV.EXPO_PUBLIC_FIREBASE_APP_ID],
      ['EXPO_PUBLIC_DEMO_FIREBASE_MESSAGING_SENDER_ID', LIVE_ENV.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID],
    ]) {
      expect(() => assertConferenceEnv({ ...LIVE_ENV, [name]: value })).toThrow(new RegExp(name));
    }
  });

  it('refuses the live slot carrying the demo key', () => {
    expect(() =>
      assertConferenceEnv({ ...LIVE_ENV, EXPO_PUBLIC_FIREBASE_API_KEY: DEMO_WEB_CONFIG.apiKey }),
    ).toThrow(/EXPO_PUBLIC_FIREBASE_API_KEY is the kgc-demo-event key/);
  });

  it('refuses the live slot carrying the demo app id, even with the demo sender', () => {
    const problems = conferenceEnvProblems({
      ...LIVE_ENV,
      EXPO_PUBLIC_FIREBASE_APP_ID: DEMO_WEB_CONFIG.appId,
      EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: DEMO_WEB_CONFIG.messagingSenderId,
    });
    expect(problems.join(' ')).toMatch(/APP_ID is the kgc-demo-event app/);
    expect(problems.join(' ')).toMatch(/MESSAGING_SENDER_ID is the kgc-demo-event sender/);
  });

  it('refuses a live app id from the demo sender', () => {
    expect(() =>
      assertConferenceEnv({
        ...LIVE_ENV,
        EXPO_PUBLIC_FIREBASE_APP_ID: '1:353343181887:web:0000000000000000',
        EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: '',
      }),
    ).toThrow(/belongs to the kgc-demo-event sender/);
  });

  it('refuses a live app id whose sender differs from the sender id', () => {
    expect(() =>
      assertConferenceEnv({ ...LIVE_ENV, EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: '222222222222' }),
    ).toThrow(/belongs to sender 111111111111, but EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID is 222222222222/);
  });

  it('skips the sender match when either half is missing', () => {
    expect(conferenceEnvProblems({ ...LIVE_ENV, EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: '' })).toEqual([]);
    expect(conferenceEnvProblems({ ...LIVE_ENV, EXPO_PUBLIC_FIREBASE_APP_ID: '' })).toEqual([]);
  });

  it('reads the sender out of an app id', () => {
    expect(appIdSender('1:353343181887:web:24f7d3bf62c0917225948a')).toBe('353343181887');
    expect(appIdSender('1:000000000000:web:preview')).toBe('000000000000');
    expect(appIdSender('1:123:ios:abc')).toBe('123');
    expect(appIdSender('live-app')).toBeNull();
    expect(appIdSender('')).toBeNull();
  });
});
