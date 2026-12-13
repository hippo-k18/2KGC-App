import { describe, expect, it } from 'vitest';

import {
  SELF_ONBOARDING_OFF_MESSAGE,
  SPONSOR_SELF_ONBOARDING,
  selfOnboardingRefusal,
} from './sponsor-self-onboarding.js';
import { MAX_SPONSOR_BOOTH_NEEDS, checkSponsorRequests, validateSponsorDraft } from './sponsors-core.js';

describe('SPONSOR_SELF_ONBOARDING (T551)', () => {
  it('is off: the KGC team fills in sponsor details', () => {
    expect(SPONSOR_SELF_ONBOARDING).toBe(false);
    expect(selfOnboardingRefusal(SPONSOR_SELF_ONBOARDING)).toBe(SELF_ONBOARDING_OFF_MESSAGE);
  });

  it('refuses when off and lets everything through when on', () => {
    expect(selfOnboardingRefusal(false)).toBe(SELF_ONBOARDING_OFF_MESSAGE);
    expect(selfOnboardingRefusal(true)).toBeNull();
  });

  it('says what to do instead, in plain words', () => {
    expect(SELF_ONBOARDING_OFF_MESSAGE).toMatch(/switched off/);
    expect(SELF_ONBOARDING_OFF_MESSAGE).toMatch(/Sponsor Manager/);
    expect(SELF_ONBOARDING_OFF_MESSAGE).not.toMatch(/—/);
  });
});

describe('checkSponsorRequests: booth needs and talk title, on both forms', () => {
  it('trims, cuts booth needs and refuses a long talk title', () => {
    const ok = checkSponsorRequests({ boothNeeds: '  Power  ', sessionTitle: ' Graphs ' });
    expect(ok).toEqual({ boothNeeds: 'Power', sessionTitle: 'Graphs', fieldErrors: {} });
    expect(checkSponsorRequests({ boothNeeds: 'x'.repeat(5000), sessionTitle: '' }).boothNeeds).toHaveLength(
      MAX_SPONSOR_BOOTH_NEEDS,
    );
    expect(checkSponsorRequests({ boothNeeds: '', sessionTitle: 't'.repeat(201) }).fieldErrors.sessionTitle).toBe(
      'Keep the talk title under 200 characters.',
    );
  });

  it('the onboarding validator still uses the same rule', () => {
    const base = { name: 'Acme', description: '', website: '', links: '', wantsBooth: true, staff: '' };
    expect(validateSponsorDraft({ ...base, boothNeeds: 'Power', sessionTitle: 't'.repeat(201) }).fieldErrors).toEqual({
      sessionTitle: 'Keep the talk title under 200 characters.',
    });
    expect(validateSponsorDraft({ ...base, boothNeeds: 'Power', sessionTitle: 'Graphs' }).draft).toMatchObject({
      boothNeeds: 'Power',
      sessionTitle: 'Graphs',
    });
  });
});
