import { describe, expect, it } from 'vitest';

import {
  AVATAR_VARIANTS,
  cachedGraphAvatar,
  graphAvatar,
  monogramLetter,
  normaliseVariant,
  type GraphAvatarGeometry,
} from './graph-avatar-core';

const SIZES = [32, 36, 44, 56, 60, 88, 120];
const VARIANTS = AVATAR_VARIANTS.map((v) => v.id);
const INTERESTS = ['Ontologies', 'RAG', 'Graph Analytics', 'Data Fabric'];

function numbers(g: GraphAvatarGeometry): number[] {
  return [
    ...g.nodes.flatMap((n) => [n.x, n.y, n.r]),
    ...g.edges.flatMap((e) => [e.from.x, e.from.y, e.to.x, e.to.y, e.width]),
    ...g.rings.flatMap((r) => [r.x, r.y, r.r, r.width]),
  ];
}

describe('graphAvatar', () => {
  it('draws the same thing for the same input, every time', () => {
    for (const variant of VARIANTS) {
      const input = { seed: 'uid-ada', interests: INTERESTS, variant, size: 44, name: 'Ada Silva' };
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
    for (const variant of VARIANTS) {
      const drawings = new Set(
        ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'].map((seed) =>
          JSON.stringify(numbers(graphAvatar({ seed, interests: INTERESTS, variant, size: 44 }))),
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
    for (const variant of VARIANTS) {
      const none = graphAvatar({ seed: 'u1', variant, size: 60 });
      const two = graphAvatar({ seed: 'u1', interests: ['RAG', 'LLMs'], variant, size: 60 });
      const six = graphAvatar({
        seed: 'u1',
        interests: ['RAG', 'LLMs', 'Ontologies', 'SPARQL', 'Neo4j', 'Data Mesh'],
        variant,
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
      for (const variant of VARIANTS) {
        for (let s = 0; s < 40; s++) {
          const interests = INTERESTS.slice(0, s % 5);
          const g = graphAvatar({ seed: `seed-${s}`, interests, variant, size });
          const c = size / 2;
          const dist = (x: number, y: number) => Math.hypot(x - c, y - c);
          for (const n of g.nodes) expect(dist(n.x, n.y) + n.r).toBeLessThanOrEqual(limit);
          for (const e of g.edges) {
            expect(dist(e.from.x, e.from.y)).toBeLessThanOrEqual(limit);
            expect(dist(e.to.x, e.to.y)).toBeLessThanOrEqual(limit);
          }
          for (const r of g.rings) expect(dist(r.x, r.y) + r.r + r.width / 2).toBeLessThanOrEqual(limit);
        }
      }
    }
  });

  it('keeps marks crisp at 32 points and light at 120', () => {
    for (const variant of VARIANTS) {
      const small = graphAvatar({ seed: 'u', interests: INTERESTS, variant, size: 32 });
      for (const e of small.edges) expect(e.width).toBeGreaterThanOrEqual(1);
      for (const n of small.nodes) expect(n.r * 2).toBeGreaterThanOrEqual(3);
      const big = graphAvatar({ seed: 'u', interests: INTERESTS, variant, size: 120 });
      for (const e of big.edges) expect(e.width).toBeLessThanOrEqual(3);
      for (const e of big.edges) expect(e.width * 2).toBe(Math.round(e.width * 2));
    }
  });

  it('draws every variant with no NaN, and only the monogram has a letter', () => {
    for (const variant of VARIANTS) {
      for (const size of SIZES) {
        const g = graphAvatar({ seed: '', interests: [], variant, size, name: '' });
        expect(g.variant).toBe(variant);
        expect(g.nodes.length).toBeGreaterThan(0);
        expect(numbers(g).every(Number.isFinite)).toBe(true);
        expect(g.letter === null).toBe(variant !== 3);
      }
    }
    expect(graphAvatar({ seed: 'u', variant: 3, size: 44, name: 'ada silva' }).letter?.char).toBe('A');
  });

  it('treats a bad size or variant as the default rather than throwing', () => {
    const g = graphAvatar({ seed: 'u', size: Number.NaN, variant: 9 });
    expect(g.size).toBe(44);
    expect(g.variant).toBe(0);
    expect(numbers(g).every(Number.isFinite)).toBe(true);
  });
});

describe('normaliseVariant', () => {
  it('accepts the integers 0 to 3 and nothing else', () => {
    expect([0, 1, 2, 3].map(normaliseVariant)).toEqual([0, 1, 2, 3]);
    for (const bad of [-1, 4, 1.5, '2', null, undefined, Number.NaN]) {
      expect(normaliseVariant(bad)).toBe(0);
    }
  });
});

describe('monogramLetter', () => {
  it('takes the first letter or digit', () => {
    expect(monogramLetter('  ada')).toBe('A');
    expect(monogramLetter('(Émile)')).toBe('É');
    expect(monogramLetter('')).toBe('•');
  });
});

describe('cachedGraphAvatar', () => {
  it('returns the same object for the same input, and matches the uncached drawing', () => {
    const input = { seed: 'u', interests: ['RAG'], variant: 1, size: 44 };
    expect(cachedGraphAvatar(input)).toBe(cachedGraphAvatar({ ...input, interests: ['rag'] }));
    expect(cachedGraphAvatar(input)).toEqual(graphAvatar(input));
  });
});
