import { describe, expect, it } from 'vitest';

import { backdropLayout, drift } from './backdrop-core';

describe('backdropLayout', () => {
  it('is the same graph for the same seed and different for another', () => {
    expect(backdropLayout('agenda', 200, 90)).toEqual(backdropLayout('agenda', 200, 90));
    expect(backdropLayout('agenda', 200, 90)).not.toEqual(backdropLayout('people', 200, 90));
  });

  it('keeps every node inside the box', () => {
    const { nodes } = backdropLayout('me', 180, 80, 9, 2, 8);
    expect(nodes.length).toBeGreaterThan(4);
    for (const n of nodes) {
      expect(n.x).toBeGreaterThanOrEqual(8);
      expect(n.x).toBeLessThanOrEqual(172);
      expect(n.y).toBeGreaterThanOrEqual(8);
      expect(n.y).toBeLessThanOrEqual(72);
    }
  });

  it('joins each node at least once and lists each edge once', () => {
    const { nodes, edges } = backdropLayout('community', 220, 100);
    const touched = new Set(edges.flat());
    expect(touched.size).toBe(nodes.length);
    const keys = edges.map(([a, b]) => `${a}-${b}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(edges.every(([a, b]) => a < b)).toBe(true);
  });
});

describe('drift', () => {
  it('stays within its amplitude and comes back around', () => {
    const n = { x: 50, y: 40, phase: 0.3 };
    for (let t = 0; t <= 1; t += 0.1) {
      const p = drift(n, t, 4);
      expect(Math.abs(p.x - 50)).toBeLessThanOrEqual(4.0001);
      expect(Math.abs(p.y - 40)).toBeLessThanOrEqual(2.0001);
    }
    expect(drift(n, 0, 4).x).toBeCloseTo(drift(n, 1, 4).x);
  });
});
