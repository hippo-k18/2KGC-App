import { describe, expect, it } from 'vitest';

import { isLinkedInUrl, isXUrl } from '@kgc/shared';

import { FIXTURE_SPEAKERS } from './agenda';
import { FIXTURE_ATTENDEES } from './attendees';
import { isSampleSocialUrl } from './social';

/** Sample links are in the stored form, so the buttons show and nothing real is named. */
describe('sample LinkedIn and X links', () => {
  it('knows its own links from a real person\'s, so only those stay closed (T611)', () => {
    for (const p of [...FIXTURE_ATTENDEES, ...FIXTURE_SPEAKERS]) {
      for (const url of [p.social?.linkedin, p.social?.x]) if (url) expect(isSampleSocialUrl(url), url).toBe(true);
    }
    for (const url of ['https://www.linkedin.com/in/sample-smith', 'https://www.linkedin.com/in/ana-kgc', 'https://x.com/smpl_ana']) {
      expect(isSampleSocialUrl(url)).toBe(false);
    }
  });

  const people = [...FIXTURE_ATTENDEES, ...FIXTURE_SPEAKERS];

  it('gives every sample person a canonical, obviously sample LinkedIn link', () => {
    for (const p of people) {
      expect(isLinkedInUrl(p.social?.linkedin), p.name).toBe(true);
      expect(p.social?.linkedin).toMatch(/^https:\/\/www\.linkedin\.com\/in\/sample-[a-z0-9-]+-kgc$/);
    }
  });

  it('gives most of them an X handle in the stored form', () => {
    const xs = people.map((p) => p.social?.x).filter(Boolean);
    expect(xs.length).toBeGreaterThan(people.length / 2);
    for (const x of xs) {
      expect(isXUrl(x)).toBe(true);
      expect(x).toMatch(/^https:\/\/x\.com\/smpl_[a-z0-9]+_kgc$/);
    }
  });
});
