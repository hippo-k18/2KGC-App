import { describe, expect, it } from 'vitest';

import { keysToClearOnSignOut } from './sign-out-cleanup-core';

describe('keysToClearOnSignOut', () => {
  it('clears stamps, badges and the feedback name in both conferences', () => {
    const keys = [
      'kgc.booth-passport',
      'kgc.booth-passport.reg_a',
      'demo:kgc.booth-passport.reg_a',
      'kgc.badge.v2.reg_a',
      'demo:kgc.badge.v1.reg_a',
      'kgc.feedbackName.v1',
      'demo:kgc.feedbackName.v1',
    ];
    expect(keysToClearOnSignOut(keys)).toEqual(keys);
  });

  it('keeps device settings and the conference choice', () => {
    const keep = [
      'kgc.conference.v1',
      'kgc.hideDemoConference.v1',
      'kgc.appearance',
      'kgc.tutorial.seen.reg_a',
      'other:kgc.badge.v2.x',
      'xkgc.badge.v2.x',
    ];
    expect(keysToClearOnSignOut(keep)).toEqual([]);
  });
});
