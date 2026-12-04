/**
 * The layout behind the graph backdrop on tab headers and empty states: a
 * few nodes scattered by a seeded generator and joined to their nearest
 * neighbours, so each screen has its own small graph and it is the same one
 * on every visit. Pure, so `backdrop-core.test.ts` can pin it.
 */
import { hashString, seededRandom } from './seed-core';

export interface Point {
  x: number;
  y: number;
}

export interface BackdropNode extends Point {
  r: number;
  /** 0 to 1: where in the drift cycle this node starts. */
  phase: number;
  /** Larger "hub" nodes are drawn solid; the rest are fainter. */
  hub: boolean;
}

export interface BackdropLayout {
  nodes: BackdropNode[];
  /** Index pairs into `nodes`, each pair once, lower index first. */
  edges: [number, number][];
}

/**
 * `count` nodes in a `width` by `height` box, kept `pad` from its edges, each
 * joined to its `links` nearest neighbours. Minimum spacing keeps two nodes
 * from landing on top of each other.
 */
export function backdropLayout(
  seed: string,
  width: number,
  height: number,
  count = 9,
  links = 2,
  pad = 8,
): BackdropLayout {
  const rand = seededRandom(hashString(seed));
  const nodes: BackdropNode[] = [];
  const minGap = Math.min(width, height) * 0.22;
  for (let tries = 0; nodes.length < count && tries < count * 40; tries++) {
    const x = pad + rand() * Math.max(0, width - pad * 2);
    const y = pad + rand() * Math.max(0, height - pad * 2);
    if (nodes.some((n) => Math.hypot(n.x - x, n.y - y) < minGap)) continue;
    const hub = nodes.length % 4 === 0;
    nodes.push({ x, y, r: hub ? 3.5 : 2 + rand() * 1.2, phase: rand(), hub });
  }
  const seen = new Set<string>();
  const edges: [number, number][] = [];
  nodes.forEach((n, i) => {
    const near = nodes
      .map((m, j) => ({ j, d: Math.hypot(m.x - n.x, m.y - n.y) }))
      .filter((o) => o.j !== i)
      .sort((a, b) => a.d - b.d)
      .slice(0, links);
    for (const { j } of near) {
      const pair: [number, number] = i < j ? [i, j] : [j, i];
      const key = `${pair[0]}-${pair[1]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push(pair);
    }
  });
  return { nodes, edges };
}

/**
 * Where a node is at `t` (0 to 1 around the drift cycle): a small ellipse
 * around its home, `amp` points wide. A worklet so the backdrop can move on
 * the UI thread.
 */
export function drift(node: Pick<BackdropNode, 'x' | 'y' | 'phase'>, t: number, amp: number): Point {
  'worklet';
  const a = (t + node.phase) * Math.PI * 2;
  return { x: node.x + Math.cos(a) * amp, y: node.y + Math.sin(a * 2) * amp * 0.5 };
}
