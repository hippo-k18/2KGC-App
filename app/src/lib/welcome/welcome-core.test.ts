import { describe, expect, it } from 'vitest';

import { WELCOME_TIMELINE, sheetDelay, welcomeNeeded, welcomeStorageKey } from './welcome-core';

describe('welcomeNeeded', () => {
  it('shows it to an account that has never seen it', () => {
    expect(welcomeNeeded({ profileLoaded: true, welcomedAt: undefined, seenHere: false })).toBe(true);
  });

  it('never again once the account has seen it, on any phone', () => {
    expect(welcomeNeeded({ profileLoaded: true, welcomedAt: { seconds: 1 }, seenHere: false })).toBe(false);
  });

  it('never again on this phone, even before the profile write lands', () => {
    expect(welcomeNeeded({ profileLoaded: true, welcomedAt: undefined, seenHere: true })).toBe(false);
    expect(welcomeNeeded({ profileLoaded: false, welcomedAt: undefined, seenHere: true })).toBe(false);
  });

  it('waits rather than flashing while either answer is loading', () => {
    expect(welcomeNeeded({ profileLoaded: false, welcomedAt: undefined, seenHere: false })).toBeUndefined();
    expect(welcomeNeeded({ profileLoaded: true, welcomedAt: undefined, seenHere: undefined })).toBeUndefined();
  });

  it('remembers per account, not per phone', () => {
    expect(welcomeStorageKey('a')).not.toBe(welcomeStorageKey('b'));
  });
});

describe('the timeline', () => {
  it('takes about two seconds, less under Reduce Motion', () => {
    expect(sheetDelay(false)).toBeGreaterThanOrEqual(1500);
    expect(sheetDelay(false)).toBeLessThanOrEqual(2500);
    expect(sheetDelay(true)).toBeLessThan(sheetDelay(false));
    expect(WELCOME_TIMELINE.titleIn).toBeGreaterThan(WELCOME_TIMELINE.logoIn);
    expect(WELCOME_TIMELINE.subtitleIn).toBeLessThan(WELCOME_TIMELINE.sheetAt);
  });
});
