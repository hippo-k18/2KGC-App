import { describe, expect, it } from 'vitest';

import { cachedGraphAvatar, graphAvatar, type GraphAvatarGeometry } from './graph-avatar-core';

const SIZES = [32, 36, 44, 56, 60, 88, 120];
const INTERESTS = ['Ontologies', 'RAG', 'Graph Analytics', 'Data Fabric'];

/** `graphAvatar` at e6058245 with variant 0, rounded to 0.001. */
const PINNED = {
  colorIndex: 0,
  numbers: [30.511,  20.496,  3.272,  16.124,  32.556,  3.197,  16.097,  14.369,  2.154,  23.526,  21.049,  3.954,  23.526,  21.049,  30.511,  20.496,  1,  23.526,  21.049,  16.124,  32.556,  1,  23.526,  21.049,  16.097,  14.369,  1,  30.511,  20.496,  16.124,  32.556,  1,  16.124,  32.556,  16.097,  14.369,  1],
};

function numbers(g: GraphAvatarGeometry): number[] {
  return [
    ...g.nodes.flatMap((n) => [n.x, n.y, n.r]),
    ...g.edges.flatMap((e) => [e.from.x, e.from.y, e.to.x, e.to.y, e.width]),
  ];
}

describe('graphAvatar', () => {
  it('draws the same thing for the same input, every time', () => {
    {
      const input = { seed: 'uid-ada', interests: INTERESTS, size: 44, name: 'Ada Silva' };
      expect(graphAvatar(input)).toEqual(graphAvatar({ ...input, interests: [...INTERESTS] }));
      expect(JSON.stringify(graphAvatar(input))).toBe(JSON.stringify(graphAvatar(input)));
    }
  });

  it('ignores the order and case the interests come in', () => {
    const a = graphAvatar({ seed: 'u1', interests: INTERESTS, size: 60 });
    const b = graphAvatar({ seed: 'u1', interests: [...INTERESTS].reverse().map((i) => i.toUpperCase()), size: 60 });
    expect(a).toEqual(b);
  });

  it('draws different people differently', () => {
    {
      const drawings = new Set(
        ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'].map((seed) =>
          JSON.stringify(numbers(graphAvatar({ seed, interests: INTERESTS, size: 44 }))),
        ),
      );
      expect(drawings.size).toBe(6);
    }
  });

  it('spreads colours across the tints', () => {
    const colours = new Set(
      Array.from({ length: 60 }, (_, i) => graphAvatar({ seed: `user-${i}`, size: 44 }).colorIndex),
    );
    expect(colours.size).toBeGreaterThanOrEqual(5);
  });

  it('lets the interests shape the graph', () => {
    {
      const none = graphAvatar({ seed: 'u1', size: 60 });
      const two = graphAvatar({ seed: 'u1', interests: ['RAG', 'LLMs'], size: 60 });
      const six = graphAvatar({
        seed: 'u1',
        interests: ['RAG', 'LLMs', 'Ontologies', 'SPARQL', 'Neo4j', 'Data Mesh'],
        size: 60,
      });
      expect(numbers(two)).not.toEqual(numbers(none));
      expect(numbers(six)).not.toEqual(numbers(two));
    }
    // Constellation: one outer node per interest, between three and six.
    expect(graphAvatar({ seed: 'u', interests: ['a', 'b', 'c', 'd', 'e'], size: 60 }).nodes).toHaveLength(6);
    expect(graphAvatar({ seed: 'u', interests: ['a', 'b', 'c'], size: 60 }).nodes).toHaveLength(4);
  });

  it('keeps every mark inside the circle, with padding, from 32 to 120 points', () => {
    for (const size of SIZES) {
      const limit = size / 2 - Math.max(2, size * 0.13) + 1e-9;
      {
        for (let s = 0; s < 40; s++) {
          const interests = INTERESTS.slice(0, s % 5);
          const g = graphAvatar({ seed: `seed-${s}`, interests, size });
          const c = size / 2;
          const dist = (x: number, y: number) => Math.hypot(x - c, y - c);
          for (const n of g.nodes) expect(dist(n.x, n.y) + n.r).toBeLessThanOrEqual(limit);
          for (const e of g.edges) {
            expect(dist(e.from.x, e.from.y)).toBeLessThanOrEqual(limit);
            expect(dist(e.to.x, e.to.y)).toBeLessThanOrEqual(limit);
          }
        }
      }
    }
  });

  it('keeps marks crisp at 32 points and light at 120', () => {
    {
      const small = graphAvatar({ seed: 'u', interests: INTERESTS, size: 32 });
      for (const e of small.edges) expect(e.width).toBeGreaterThanOrEqual(1);
      for (const n of small.nodes) expect(n.r * 2).toBeGreaterThanOrEqual(3);
      const big = graphAvatar({ seed: 'u', interests: INTERESTS, size: 120 });
      for (const e of big.edges) expect(e.width).toBeLessThanOrEqual(3);
      for (const e of big.edges) expect(e.width * 2).toBe(Math.round(e.width * 2));
    }
  });

  it('draws the constellation for everyone, with no NaN, at every size', () => {
    for (const size of SIZES) {
      const g = graphAvatar({ seed: '', interests: [], size, name: '' });
      expect(g.nodes.length).toBeGreaterThan(0);
      expect(numbers(g).every(Number.isFinite)).toBe(true);
      expect(Object.keys(g).sort()).toEqual(['colorIndex', 'edges', 'nodes', 'size']);
    }
  });

  it('keeps the drawing people had when the constellation was variant 0', () => {
    // Pinned from the T496 build: uid demo_001 with two interests at 44 pt.
    const g = graphAvatar({ seed: 'demo_001', interests: ['RAG', 'Ontologies'], size: 44 });
    expect(g.colorIndex).toBe(PINNED.colorIndex);
    expect(numbers(g).map((n) => Math.round(n * 1000) / 1000)).toEqual(PINNED.numbers);
  });

  it('treats a bad size as the default rather than throwing', () => {
    const g = graphAvatar({ seed: 'u', size: Number.NaN });
    expect(g.size).toBe(44);
    expect(numbers(g).every(Number.isFinite)).toBe(true);
  });
});

describe('cachedGraphAvatar', () => {
  it('returns the same object for the same input, and matches the uncached drawing', () => {
    const input = { seed: 'u', interests: ['RAG'], size: 44 };
    expect(cachedGraphAvatar(input)).toBe(cachedGraphAvatar({ ...input, interests: ['rag'] }));
    expect(cachedGraphAvatar(input)).toEqual(graphAvatar(input));
  });
});
