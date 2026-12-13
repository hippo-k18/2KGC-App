import { describe, expect, it } from 'vitest';

import {
  INTRO_REPROMPT_MS,
  afterNotNow,
  introEventLabel,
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
      }, 'KGC 2027'),
    ).toBe(
      "Hi everyone! I'm Ada, Data Engineer at Acme. I'm interested in GraphRAG and Ontologies. Looking forward to meeting you at KGC 2027!",
    );
  });

  it('drops what the profile does not have', () => {
    expect(introPostText({ name: 'Ada' }, 'KGC 2027')).toBe("Hi everyone! I'm Ada. Looking forward to meeting you at KGC 2027!");
    expect(introPostText({ name: 'Ada', company: 'Acme' }, 'KGC 2027')).toBe(
      "Hi everyone! I'm Ada. I work at Acme. Looking forward to meeting you at KGC 2027!",
    );
    expect(introPostText(null, 'KGC 2027')).toBe('Hi everyone! Looking forward to meeting you at KGC 2027!');
  });

  it('lists up to three interests with "and"', () => {
    expect(introPostText({ name: 'Bo', interests: ['A', 'B', 'C', 'D'] }, 'KGC 2027')).toContain("I'm interested in A, B and C.");
  });

  it('has no em dash', () => {
    expect(introPostText({ name: 'Ada', title: 'CTO', company: 'X', interests: ['a'] }, 'KGC 2027')).not.toMatch(/—/);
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

describe('a profile named after its email address', () => {
  it('leaves the name out rather than introducing an address', () => {
    expect(introPostText({ name: 'ada@example.com', title: 'CTO', company: 'X' }, 'KGC 2027')).toBe(
      "Hi everyone! I'm a CTO at X. Looking forward to meeting you at KGC 2027!",
    );
  });
});

describe('introEventLabel', () => {
  it('names the conference the person is in', () => {
    expect(introEventLabel({ id: 'kgc-2027', name: 'KGC 2027' })).toBe('KGC 2027');
    expect(introEventLabel({ id: 'demo', name: 'Demo Conference' })).toBe('the Demo Conference');
  });

  it('ends the demo draft with the Demo Conference, not KGC 2027', () => {
    const text = introPostText({ name: 'Ada' }, introEventLabel({ id: 'demo', name: 'Demo Conference' }));
    expect(text).toBe("Hi everyone! I'm Ada. Looking forward to meeting you at the Demo Conference!");
    expect(text).not.toContain('KGC 2027');
  });
});
