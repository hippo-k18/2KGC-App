/**
 * The default avatar: a small graph drawn from who the person is, in place of
 * two initials.
 *
 * Pure geometry, no React and no React Native, so it is pinned by
 * `graph-avatar-core.test.ts` and the component only has to paint it.
 *
 * ── What decides the drawing ────────────────────────────────────────────────
 *
 *   · `seed` (the uid, or the name when there is no uid) picks the colour, the
 *     rotation and the jitter. The same person is the same drawing on every
 *     device and every run.
 *   · `interests` decide the structure: how many nodes, how big each one is,
 *     and which of them are linked. Order does not matter, so two screens that
 *     list the same interests differently still agree.
 *   · `variant` is the concept the person picked on Edit profile (0 to 3).
 *
 * ── Fitting the circle ──────────────────────────────────────────────────────
 *
 * Every mark stays inside the circle with padding, at any size from 32 to 120
 * points: a node's centre is placed at most `inner - r` from the middle, and a
 * line between two points inside a circle stays inside it. Marks have minimum
 * sizes (a 1 pt line, a node no smaller than 3 pt across) so a 32 pt row avatar
 * is still crisp, and grow slower than the canvas so a 120 pt one is not heavy.
 */

export interface Point {
  x: number;
  y: number;
}

/** `strong` is the tint's foreground, `soft` the same at reduced opacity. */
export type Tone = 'strong' | 'soft';

export interface AvatarNode extends Point {
  /** Radius, in points. */
  r: number;
  tone: Tone;
  /** Drawn as a ring on the background colour instead of a filled dot. */
  hollow?: boolean;
}

export interface AvatarEdge {
  from: Point;
  to: Point;
  width: number;
  tone: Tone;
}

/** An unfilled circle (the orbit concept). */
export interface AvatarRing extends Point {
  r: number;
  width: number;
  tone: Tone;
}

export interface GraphAvatarGeometry {
  size: number;
  variant: AvatarVariant;
  /** Index into the tint list; the component reduces it modulo its length. */
  colorIndex: number;
  edges: AvatarEdge[];
  rings: AvatarRing[];
  nodes: AvatarNode[];
  /** The monogram concept: one letter in the middle. */
  letter: { char: string; fontSize: number } | null;
}

export const AVATAR_VARIANTS = [
  { id: 0, name: 'Constellation' },
  { id: 1, name: 'Orbit' },
  { id: 2, name: 'Lattice' },
  { id: 3, name: 'Monogram' },
] as const;

export type AvatarVariant = 0 | 1 | 2 | 3;

/** How many tints `theme.ts` offers for graph avatars. */
export const GRAPH_TINT_COUNT = 6;

/** Anything that is not an integer from 0 to 3 reads as the default. */
export function normaliseVariant(value: unknown): AvatarVariant {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 3
    ? (value as AvatarVariant)
    : 0;
}

/** FNV-1a: a stable 32-bit hash of a string. */
export function hash32(value: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32, the same PRNG as `components/graph/primitives.tsx`. */
export function prng(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/** The first letter of the name, upper case; `?` never, a dot when empty. */
export function monogramLetter(name: string | undefined): string {
  const first = (name ?? '').trim().match(/[\p{L}\p{N}]/u)?.[0];
  return first ? first.toUpperCase() : '•';
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const TAU = Math.PI * 2;

/** Distinct, sorted, non-empty interests: order on the page must not matter. */
function interestKeys(interests: readonly string[] | undefined): string[] {
  return [...new Set((interests ?? []).map((i) => i.trim().toLowerCase()).filter(Boolean))].sort();
}

interface Metrics {
  c: number;
  /** Radius every mark must stay within. */
  inner: number;
  /** Node radius at this size. */
  node: number;
  /** Line width at this size. */
  line: number;
  /** The thinner line for secondary links. */
  thin: number;
}

function metrics(size: number): Metrics {
  // Sub-linear, so marks grow slower than the canvas: 1 at 32 pt, ~3 at 120.
  const u = Math.pow(size / 32, 0.82);
  const pad = Math.max(2, size * 0.13);
  return {
    c: size / 2,
    inner: size / 2 - pad,
    node: Math.max(1.6, 2.1 * u),
    // Whole and half points only: a 1.3 pt line renders blurred on Android.
    line: Math.max(1, Math.round(0.72 * u * 2) / 2),
    thin: Math.max(1, Math.round(0.45 * u * 2) / 2),
  };
}

function polar(m: Metrics, angle: number, dist: number): Point {
  return { x: m.c + Math.cos(angle) * dist, y: m.c + Math.sin(angle) * dist };
}

/** 0..1 from a string, for a per-interest property every person shares. */
function unit(key: string): number {
  return (hash32(key) % 1000) / 1000;
}

/**
 * Constellation: a hub with the person's interests around it, and a link
 * between two neighbouring interests when the pair hashes that way.
 */
function constellation(m: Metrics, rnd: () => number, keys: string[], seedHash: number) {
  const k = keys.length ? clamp(keys.length, 3, 6) : 3 + (seedHash % 3);
  const hubR = m.node * 1.45;
  const hub: AvatarNode = {
    ...polar(m, rnd() * TAU, rnd() * m.inner * 0.14),
    r: hubR,
    tone: 'strong',
  };
  const base = rnd() * TAU;
  const step = TAU / k;
  const outer: AvatarNode[] = [];
  for (let i = 0; i < k; i++) {
    const key = keys[i] ?? `~${seedHash}:${i}`;
    const r = m.node * (0.72 + 0.5 * unit(key));
    const angle = base + i * step + (rnd() - 0.5) * step * 0.45;
    const dist = (m.inner - r) * (0.66 + 0.34 * rnd());
    outer.push({ ...polar(m, angle, dist), r, tone: i % 3 === 2 ? 'soft' : 'strong' });
  }
  const edges: AvatarEdge[] = outer.map((n) => ({ from: hub, to: n, width: m.line, tone: 'strong' }));
  for (let i = 0; i < k; i++) {
    const j = (i + 1) % k;
    const a = keys[i] ?? `~${seedHash}:${i}`;
    const b = keys[j] ?? `~${seedHash}:${j}`;
    if (hash32(`${a}|${b}`) % 2 === 0) {
      edges.push({ from: outer[i], to: outer[j], width: m.thin, tone: 'soft' });
    }
  }
  return { edges, rings: [] as AvatarRing[], nodes: [...outer, hub] };
}

/** Orbit: two rings around a centre, with the interests sitting on them. */
function orbit(m: Metrics, rnd: () => number, keys: string[], seedHash: number) {
  const nodeR = m.node;
  const outerR = m.inner - nodeR;
  const innerR = outerR * 0.52;
  const ringW = m.thin;
  const rings: AvatarRing[] = [
    { x: m.c, y: m.c, r: outerR, width: ringW, tone: 'soft' },
    { x: m.c, y: m.c, r: innerR, width: ringW, tone: 'soft' },
  ];
  const centre: AvatarNode = { x: m.c, y: m.c, r: nodeR * 1.35, tone: 'strong' };
  const nOuter = keys.length ? clamp(Math.ceil(keys.length / 2) + 1, 2, 4) : 2 + (seedHash % 2);
  const nInner = keys.length > 3 ? 2 : 1;
  const nodes: AvatarNode[] = [];
  const edges: AvatarEdge[] = [];
  const innerNodes: AvatarNode[] = [];
  const innerBase = rnd() * TAU;
  for (let i = 0; i < nInner; i++) {
    const key = keys[i] ?? `~${seedHash}:in${i}`;
    const n: AvatarNode = {
      ...polar(m, innerBase + (i * TAU) / nInner + (unit(key) - 0.5) * 0.6, innerR),
      r: nodeR * 0.95,
      tone: 'strong',
    };
    innerNodes.push(n);
    edges.push({ from: centre, to: n, width: m.line, tone: 'strong' });
  }
  const outerBase = rnd() * TAU;
  for (let i = 0; i < nOuter; i++) {
    const key = keys[nInner + i] ?? `~${seedHash}:out${i}`;
    const n: AvatarNode = {
      ...polar(m, outerBase + (i * TAU) / nOuter + (unit(key) - 0.5) * 0.7, outerR),
      r: nodeR * (0.75 + 0.25 * unit(key)),
      tone: i === 0 ? 'strong' : 'soft',
      hollow: i === 0,
    };
    nodes.push(n);
    // Link to the nearest inner node: a moon to its planet.
    let best = innerNodes[0];
    let bestD = Infinity;
    for (const p of innerNodes) {
      const d = (p.x - n.x) ** 2 + (p.y - n.y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    if (i < 2) edges.push({ from: best, to: n, width: m.thin, tone: 'soft' });
  }
  return { edges, rings, nodes: [...nodes, ...innerNodes, centre] };
}

/** Lattice: a 3 by 3 grid, faint, with one bright path walked through it. */
function lattice(m: Metrics, rnd: () => number, keys: string[], seedHash: number) {
  const dotR = Math.max(1.5, m.node * 0.55);
  const pathR = m.node * 0.9;
  const endR = m.node * 1.2;
  // Corners sit at gap·√2 from the middle (gap·1 on the diamond's points).
  const gap = ((m.inner - endR) / Math.SQRT2) * 0.98;
  const diamond = seedHash % 2 === 1;
  const rot = diamond ? Math.PI / 4 : 0;
  const at = (i: number, j: number): Point => {
    const dx = (i - 1) * gap;
    const dy = (j - 1) * gap;
    return {
      x: m.c + dx * Math.cos(rot) - dy * Math.sin(rot),
      y: m.c + dx * Math.sin(rot) + dy * Math.cos(rot),
    };
  };
  const grid: Point[] = [];
  for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) grid.push(at(i, j));
  const thin = 1;
  const edges: AvatarEdge[] = [];
  for (let j = 0; j < 3; j++) {
    for (let i = 0; i < 3; i++) {
      if (i < 2) edges.push({ from: grid[j * 3 + i], to: grid[j * 3 + i + 1], width: thin, tone: 'soft' });
      if (j < 2) edges.push({ from: grid[j * 3 + i], to: grid[(j + 1) * 3 + i], width: thin, tone: 'soft' });
    }
  }

  // A self-avoiding walk. Its length comes from the interests, its turns from
  // the interests and the seed together.
  const length = keys.length ? clamp(keys.length + 2, 3, 6) : 3 + (seedHash % 2);
  const walkRnd = prng(seedHash ^ hash32(keys.join('|')));
  let cell = Math.floor(rnd() * 9);
  const path = [cell];
  while (path.length < length) {
    const i = cell % 3;
    const j = Math.floor(cell / 3);
    const next = [
      i > 0 ? cell - 1 : -1,
      i < 2 ? cell + 1 : -1,
      j > 0 ? cell - 3 : -1,
      j < 2 ? cell + 3 : -1,
    ].filter((c) => c >= 0 && !path.includes(c));
    if (!next.length) break;
    cell = next[Math.floor(walkRnd() * next.length)];
    path.push(cell);
  }
  for (let p = 1; p < path.length; p++) {
    edges.push({ from: grid[path[p - 1]], to: grid[path[p]], width: m.line, tone: 'strong' });
  }
  const nodes: AvatarNode[] = grid.map((g, idx) => {
    const pos = path.indexOf(idx);
    if (pos < 0) return { ...g, r: dotR, tone: 'soft' };
    if (pos === 0) return { ...g, r: endR, tone: 'strong', hollow: true };
    if (pos === path.length - 1) return { ...g, r: endR, tone: 'strong' };
    return { ...g, r: pathR, tone: 'strong' };
  });
  return { edges, rings: [] as AvatarRing[], nodes };
}

/** Monogram: the first letter inside an open ring of linked nodes. */
function monogram(m: Metrics, rnd: () => number, keys: string[], seedHash: number) {
  const count = keys.length ? clamp(keys.length + 3, 5, 8) : 5 + (seedHash % 2);
  const r = Math.max(1.5, m.node * 0.7);
  const ringR = m.inner - r * 1.4;
  const base = rnd() * TAU;
  const gapAt = Math.floor(rnd() * count);
  const nodes: AvatarNode[] = [];
  for (let i = 0; i < count; i++) {
    nodes.push({
      ...polar(m, base + (i * TAU) / count, ringR),
      r: i === gapAt ? r * 1.4 : r,
      tone: i === gapAt || i % 2 === 0 ? 'strong' : 'soft',
    });
  }
  const edges: AvatarEdge[] = [];
  for (let i = 0; i < count; i++) {
    // One link left out, so the ring reads as a path someone could extend.
    if (i === gapAt) continue;
    edges.push({ from: nodes[i], to: nodes[(i + 1) % count], width: m.thin, tone: 'soft' });
  }
  return { edges, rings: [] as AvatarRing[], nodes };
}

const DRAW = [constellation, orbit, lattice, monogram] as const;

export interface GraphAvatarInput {
  /** The uid; the name when there is none. */
  seed: string;
  interests?: readonly string[];
  variant?: number;
  size: number;
  /** For the monogram concept's letter. */
  name?: string;
}

export function graphAvatar(input: GraphAvatarInput): GraphAvatarGeometry {
  const size = Number.isFinite(input.size) && input.size > 0 ? input.size : 44;
  const variant = normaliseVariant(input.variant);
  const seed = input.seed || input.name || '?';
  const seedHash = hash32(seed);
  const keys = interestKeys(input.interests);
  const m = metrics(size);
  const rnd = prng(seedHash ^ Math.imul(variant + 1, 0x9e3779b1));
  const drawn = DRAW[variant](m, rnd, keys, seedHash);
  return {
    size,
    variant,
    colorIndex: seedHash % GRAPH_TINT_COUNT,
    ...drawn,
    letter:
      variant === 3
        ? { char: monogramLetter(input.name ?? input.seed), fontSize: Math.round(size * 0.4 * 2) / 2 }
        : null,
  };
}

/**
 * A small cache, because a People list draws the same few hundred avatars
 * again on every scroll and filter change.
 */
const cache = new Map<string, GraphAvatarGeometry>();
const CACHE_MAX = 600;

export function cachedGraphAvatar(input: GraphAvatarInput): GraphAvatarGeometry {
  const key = [
    input.seed,
    normaliseVariant(input.variant),
    input.size,
    normaliseVariant(input.variant) === 3 ? monogramLetter(input.name ?? input.seed) : '',
    interestKeys(input.interests).join('|'),
  ].join('\u0000');
  const hit = cache.get(key);
  if (hit) return hit;
  const made = graphAvatar(input);
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(key, made);
  return made;
}
