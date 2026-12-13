import { describe, expect, it } from 'vitest';

import {
  INTRO_REPROMPT_MS,
  afterNotNow,
  introPostText,
  introPromptDue,
  parseIntroState,
} from './intro-post-core';

describe('introPostText', () => {
  it('builds the full sample from a complete profile', () => {
    expect(
      introPostText({
        name: 'Ada Lovelace',
        title: 'Data Engineer',
        company: 'Acme',
        interests: ['GraphRAG', 'Ontologies'],
      }),
    ).toBe(
      "Hi everyone! I'm Ada, Data Engineer at Acme. I'm interested in GraphRAG and Ontologies. Looking forward to meeting you at KGC 2027!",
    );
  });

  it('drops what the profile does not have', () => {
    expect(introPostText({ name: 'Ada' })).toBe("Hi everyone! I'm Ada. Looking forward to meeting you at KGC 2027!");
    expect(introPostText({ name: 'Ada', company: 'Acme' })).toBe(
      "Hi everyone! I'm Ada. I work at Acme. Looking forward to meeting you at KGC 2027!",
    );
    expect(introPostText(null)).toBe('Hi everyone! Looking forward to meeting you at KGC 2027!');
  });

  it('lists up to three interests with "and"', () => {
    expect(introPostText({ name: 'Bo', interests: ['A', 'B', 'C', 'D'] })).toContain("I'm interested in A, B and C.");
  });

  it('has no em dash', () => {
    expect(introPostText({ name: 'Ada', title: 'CTO', company: 'X', interests: ['a'] })).not.toMatch(/—/);
  });
});

describe('introPromptDue', () => {
  const fresh = parseIntroState(null);
  it('shows on the first visit', () => {
    expect(introPromptDue(fresh, 0, false)).toBe(true);
  });
  it('never shows to someone who has posted', () => {
    expect(introPromptDue(fresh, 0, true)).toBe(false);
    expect(introPromptDue({ ...fresh, done: true }, 0, false)).toBe(false);
  });
  it('asks once more a day after Not now, then never', () => {
    const once = afterNotNow(fresh, 1000);
    expect(introPromptDue(once, 1000 + INTRO_REPROMPT_MS - 1, false)).toBe(false);
    expect(introPromptDue(once, 1000 + INTRO_REPROMPT_MS, false)).toBe(true);
    const twice = afterNotNow(once, 1000 + INTRO_REPROMPT_MS);
    expect(introPromptDue(twice, 1e15, false)).toBe(false);
  });
  it('survives a corrupt stored value', () => {
    expect(parseIntroState('{nope')).toEqual(fresh);
  });
});
