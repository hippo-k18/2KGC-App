import { describe, expect, it } from 'vitest';

import { networkLayout, networkModel } from './network-core';

describe('networkModel', () => {
  it('puts saved and messaged people first, once each, up to the limit', () => {
    const m = networkModel(
      ['RAG'],
      [
        { uid: 'a', interests: ['RAG'] },
        { uid: 'b', close: true },
        { uid: 'a', interests: ['RAG'] },
        { uid: 'c', interests: [] },
      ],
      5,
      2,
    );
    expect(m.people.map((p) => p.uid)).toEqual(['b', 'a']);
  });

  it('links a person to the interests they share, at most two, else to you', () => {
    const m = networkModel(
      ['RAG', 'Ontologies', 'SPARQL'],
      [
        { uid: 'a', interests: ['sparql', 'rag', 'ontologies'] },
        { uid: 'b', interests: ['Cooking'] },
      ],
    );
    expect(m.people[0].links).toHaveLength(2);
    expect(m.people[1].links).toEqual([]);
  });

  it('shows the interests most shared first, and no duplicates', () => {
    const m = networkModel(
      ['Cooking', 'RAG', 'rag', 'Ontologies'],
      [
        { uid: 'a', interests: ['Ontologies', 'RAG'] },
        { uid: 'b', interests: ['Ontologies'] },
      ],
      2,
    );
    expect(m.interests).toEqual(['Ontologies', 'RAG']);
  });
});

describe('networkLayout', () => {
  it('keeps every node inside the box and gives one edge per link', () => {
    const m = networkModel(
      ['A', 'B', 'C', 'D', 'E'],
      Array.from({ length: 6 }, (_, i) => ({ uid: `p${i}`, interests: i % 2 ? ['A', 'C'] : [] })),
    );
    const l = networkLayout(m, 343, 200, 15);
    for (const p of l.people) {
      expect(p.x - 15).toBeGreaterThanOrEqual(0);
      expect(p.x + 15).toBeLessThanOrEqual(343);
      expect(p.y - 15).toBeGreaterThanOrEqual(0);
      expect(p.y + 15).toBeLessThanOrEqual(200);
    }
    expect(l.interests).toHaveLength(5);
    expect(l.edges).toHaveLength(5 + 3 * 2 + 3);
    const pts = [l.me, ...l.interests, ...l.people];
    expect(pts.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
  });

  it('copes with nobody and nothing', () => {
    const l = networkLayout(networkModel([], []), 300, 180);
    expect(l.edges).toEqual([]);
    expect(l.me).toEqual({ x: 150, y: 90 });
  });
});
