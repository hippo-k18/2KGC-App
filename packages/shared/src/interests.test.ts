import { describe, expect, it } from 'vitest';

import {
  INDUSTRY_INTERESTS,
  INTERESTS,
  LEGACY_INTERESTS,
  MAX_INTERESTS,
  TOPIC_INTERESTS,
  foldInterest,
  interestsNeedMigration,
  migrateInterest,
  migrateInterests,
} from './interests';

describe('the interest list', () => {
  it('mixes industries and topics, with no duplicates', () => {
    expect(INDUSTRY_INTERESTS).toContain('Healthcare & Life Sciences');
    expect(INDUSTRY_INTERESTS).toContain('Finance & Banking');
    expect(TOPIC_INTERESTS).toContain('Knowledge Graphs');
    expect(TOPIC_INTERESTS).toContain('GenAI & LLMs');
    const folded = INTERESTS.map((i) => foldInterest(i.label));
    expect(new Set(folded).size).toBe(folded.length);
  });

  it('no longer offers track names attendees found confusing', () => {
    const labels = INTERESTS.map((i) => i.label);
    for (const gone of ['EU Projects', 'Open Knowledge Networks', 'General Track', 'Business Use Cases']) {
      expect(labels).not.toContain(gone);
    }
  });

  it('maps every legacy label onto current labels only', () => {
    const current = new Set(INTERESTS.map((i) => i.label));
    for (const to of Object.values(LEGACY_INTERESTS)) {
      for (const label of to ?? []) expect(current.has(label)).toBe(true);
    }
  });
});

describe('migrateInterest', () => {
  it('keeps a current label, in its own spelling', () => {
    expect(migrateInterest('Knowledge Graphs')).toEqual(['Knowledge Graphs']);
    expect(migrateInterest('knowledge graphs')).toEqual(['Knowledge Graphs']);
    expect(migrateInterest('genai and llms')).toEqual(['GenAI & LLMs']);
  });

  it('translates the old track names', () => {
    expect(migrateInterest('Health Care')).toEqual(['Healthcare & Life Sciences']);
    expect(migrateInterest('EU Projects')).toEqual(['Government & Public Sector']);
    expect(migrateInterest('Ontologies, Taxonomies, Data Modeling')).toEqual(['Ontologies & Taxonomies']);
    expect(migrateInterest('Content Knowledge Graphs')).toEqual(['Knowledge Graphs', 'Media & Publishing']);
  });

  it('drops retired and unknown labels', () => {
    expect(migrateInterest('General Track')).toEqual([]);
    expect(migrateInterest('Underwater basket weaving')).toEqual([]);
    expect(migrateInterest('   ')).toEqual([]);
  });
});

describe('migrateInterests', () => {
  it('keeps the order, removes duplicates the translation creates', () => {
    expect(
      migrateInterests(['Health Care', 'Healthcare', 'Graph Data Science', 'Knowledge Graphs', 'Content Knowledge Graphs']),
    ).toEqual(['Healthcare & Life Sciences', 'Graph Data Science', 'Knowledge Graphs', 'Media & Publishing']);
  });

  it('is a no-op on a current list, and on nothing', () => {
    const current = ['Finance & Banking', 'GenAI & LLMs'];
    expect(migrateInterests(current)).toEqual(current);
    expect(interestsNeedMigration(current)).toBe(false);
    expect(migrateInterests(undefined)).toEqual([]);
    expect(migrateInterests(null)).toEqual([]);
  });

  it('flags a list with any old label', () => {
    expect(interestsNeedMigration(['SEO'])).toBe(true);
    expect(interestsNeedMigration(['knowledge graphs'])).toBe(true);
  });

  it('never returns more than the rules allow', () => {
    expect(migrateInterests(INTERESTS.map((i) => i.label)).length).toBe(MAX_INTERESTS);
  });
});
