import { describe, expect, it } from 'vitest';

import { FIXTURE_SESSIONS } from '@/data/demo/agenda';
import { FIXTURE_ATTENDEE_SAVED, FIXTURE_ATTENDEES } from '@/data/demo/attendees';
import {
  candidatePool,
  rankSuggestions,
  reasonLine,
  type Candidate,
  type SessionFacts,
} from '@/lib/data/suggestions-core';

function person(uid: string, name: string, interests: string[], extra: Partial<Candidate> = {}): Candidate {
  return { id: uid, uid, name, interests, eventId: 'e', updatedAt: null as never, ...extra };
}

const SESSIONS: SessionFacts[] = [
  { id: 's1', trackNames: ['Data Engineering'], tags: ['etl'] },
  { id: 's2', trackNames: ['Graph Analytics'], tags: ['gnn'] },
  { id: 's3', trackNames: ['Ontologies'], tags: ['rdf'] },
];

const noSaves = () => null;

describe('rankSuggestions', () => {
  it('puts shared interests ahead of everything else', () => {
    const pool = [
      person('a', 'Ada', ['RAG']),
      person('b', 'Ben', ['RAG', 'Ontologies', 'Graph Analytics']),
      person('c', 'Cy', ['Cooking']),
    ];
    const out = rankSuggestions({
      me: { uid: 'me', interests: ['rag', 'ontologies', 'graph analytics'], saved: [] },
      pool,
      sessions: SESSIONS,
      theirSaved: noSaves,
    });
    expect(out.map((s) => s.person.uid)).toEqual(['b', 'a']);
    expect(out[0].reason).toBe('3 shared interests: RAG, Ontologies, Graph Analytics');
    expect(out[1].reason).toBe('Also into RAG');
  });

  it('counts sessions both saved, when theirs are known', () => {
    const out = rankSuggestions({
      me: { uid: 'me', interests: [], saved: new Set(['s1', 's2']) },
      pool: [person('a', 'Ada', []), person('b', 'Ben', [])],
      sessions: SESSIONS,
      theirSaved: (uid) => (uid === 'b' ? ['s1', 's2'] : null),
    });
    expect(out[0].person.uid).toBe('b');
    expect(out[0].reason).toBe('Both saved 2 sessions');
    // Ada's saves are unknown and she lists no interest, so nothing links her.
    expect(out.map((s) => s.person.uid)).toEqual(['b']);
  });

  it('links a real person through a track you save into', () => {
    const out = rankSuggestions({
      me: { uid: 'me', interests: [], saved: ['s1'] },
      pool: [person('a', 'Ada', ['Data Engineering'])],
      sessions: SESSIONS,
      theirSaved: noSaves,
    });
    expect(out[0].reason).toBe('Also in Data Engineering');
  });

  it('leaves out yourself and anyone blocked', () => {
    const pool = [person('me', 'Me', ['RAG']), person('x', 'Xan', ['RAG']), person('y', 'Yan', ['RAG'])];
    const out = rankSuggestions({
      me: { uid: 'me', interests: ['RAG'], saved: [] },
      pool,
      sessions: [],
      theirSaved: noSaves,
      blocked: new Set(['x']),
    });
    expect(out.map((s) => s.person.uid)).toEqual(['y']);
  });

  it('breaks ties by name, then uid', () => {
    const pool = [person('2', 'Zoe', ['RAG']), person('3', 'Amy', ['RAG']), person('1', 'Amy', ['RAG'])];
    const out = rankSuggestions({
      me: { uid: 'me', interests: ['RAG'], saved: [] },
      pool,
      sessions: [],
      theirSaved: noSaves,
    });
    expect(out.map((s) => s.person.uid)).toEqual(['1', '3', '2']);
  });

  it('ranks a colleague below a stranger with the same overlap', () => {
    const out = rankSuggestions({
      me: { uid: 'me', interests: ['RAG'], saved: [] },
      pool: [person('a', 'Ada', ['RAG'], { company: 'Acme' }), person('b', 'Ben', ['RAG'])],
      sessions: [],
      theirSaved: noSaves,
      myCompany: 'acme',
    });
    expect(out.map((s) => s.person.uid)).toEqual(['b', 'a']);
  });

  it('says "Popular with attendees" when there is nothing to go on', () => {
    const pool = [person('a', 'Ada', ['RAG']), person('b', 'Ben', ['RAG', 'KG']), person('c', 'Cy', ['KG'])];
    const out = rankSuggestions({
      me: { uid: 'me', interests: [], saved: [] },
      pool,
      sessions: [],
      theirSaved: noSaves,
    });
    expect(out[0].person.uid).toBe('b');
    expect(out.every((s) => s.reason === 'Popular with attendees')).toBe(true);
  });

  it('ranks the sample attendees with real reasons', () => {
    const out = rankSuggestions({
      me: { uid: 'me', interests: ['GenAI and RAG', 'Knowledge Graphs'], saved: ['demo-s-103'] },
      pool: FIXTURE_ATTENDEES,
      sessions: FIXTURE_SESSIONS.map((s) => ({
        id: s.id,
        trackNames: s.primaryTrackName ? [s.primaryTrackName] : [],
        tags: s.tags ?? [],
      })),
      theirSaved: (uid) => FIXTURE_ATTENDEE_SAVED[uid] ?? null,
      limit: 3,
    });
    expect(out).toHaveLength(3);
    for (const s of out) expect(s.reason).not.toMatch(/[–—]/);
    expect(out[0].reason).toMatch(/^2 shared interests/);
  });
});

describe('reasonLine', () => {
  it('names at most three interests', () => {
    expect(reasonLine(['A', 'B', 'C', 'D'], 0, [], false)).toBe('4 shared interests: A, B, C');
  });
  it('falls back to role, then to sessions', () => {
    expect(reasonLine([], 0, [], true)).toBe('Similar role');
    expect(reasonLine([], 0, [], false)).toBe('Similar sessions');
  });
});

describe('candidatePool', () => {
  const real = [person('r1', 'Real', ['RAG'])];
  const fixtures = [person('demo-u-1', 'Sample', ['RAG']), person('demo-u-2', 'Other', ['KG'])];
  const none = () => false;

  it('never mixes the sample in when one real person exists', () => {
    expect(candidatePool(real, false, 'auto', fixtures, none)).toEqual(real);
  });

  it('uses the sample when there is no real person to suggest', () => {
    expect(candidatePool([], false, 'auto', fixtures, none).map((p) => p.uid)).toEqual([
      'demo-u-1',
      'demo-u-2',
    ]);
  });

  it('counts a directory holding only yourself as empty', () => {
    const me = [person('me', 'Me', [])];
    const out = candidatePool(me, false, 'auto', fixtures, (uid) => uid === 'me');
    expect(out.map((p) => p.uid)).toEqual(['demo-u-1', 'demo-u-2']);
  });

  it('never uses the sample in real mode', () => {
    expect(candidatePool([], false, 'real', fixtures, none)).toEqual([]);
  });

  it('does not add the sample twice when the directory already is the sample', () => {
    expect(candidatePool(fixtures, true, 'auto', fixtures, none)).toEqual(fixtures);
  });

  it('leaves out excluded sample people', () => {
    const out = candidatePool([], false, 'auto', fixtures, (uid) => uid === 'demo-u-2');
    expect(out.map((p) => p.uid)).toEqual(['demo-u-1']);
  });
});
