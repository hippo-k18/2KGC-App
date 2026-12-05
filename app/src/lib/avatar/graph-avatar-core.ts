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
 *   · There is one drawing, the constellation (T498). The orbit, lattice and
 *     monogram concepts and the picker on Edit profile are gone; a stored
 *     `avatarVariant` is ignored.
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

export interface GraphAvatarGeometry {
  size: number;
  /** Index into the tint list; the component reduces it modulo its length. */
  colorIndex: number;
  edges: AvatarEdge[];
  nodes: AvatarNode[];
}

/** How many tints `theme.ts` offers for graph avatars. */
export const GRAPH_TINT_COUNT = 6;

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
  return { edges, nodes: [...outer, hub] };
}

export interface GraphAvatarInput {
  /** The uid; the name when there is none. */
  seed: string;
  interests?: readonly string[];
  size: number;
  /** The seed when there is no uid. */
  name?: string;
}

export function graphAvatar(input: GraphAvatarInput): GraphAvatarGeometry {
  const size = Number.isFinite(input.size) && input.size > 0 ? input.size : 44;
  const seed = input.seed || input.name || '?';
  const seedHash = hash32(seed);
  const keys = interestKeys(input.interests);
  const m = metrics(size);
  // The same stream the constellation was drawn from when it was variant 0,
  // so nobody's drawing changes with the picker gone.
  const rnd = prng(seedHash ^ 0x9e3779b1);
  return {
    size,
    colorIndex: seedHash % GRAPH_TINT_COUNT,
    ...constellation(m, rnd, keys, seedHash),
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
    input.seed || input.name || '?',
    input.size,
    interestKeys(input.interests).join('|'),
  ].join('\u0000');
  const hit = cache.get(key);
  if (hit) return hit;
  const made = graphAvatar(input);
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(key, made);
  return made;
}
