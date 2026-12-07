import { DEMO_ID_PREFIX } from '@kgc/shared';

/**
 * The app treats every `demo-` id as read-only bundled sample (`isFixtureId`):
 * no replies, reactions or messages. Seeded demo documents therefore use
 * `dx-` (`DEMO_ID_PREFIX`), and every id and cross-reference taken from the
 * fixtures goes through `rekey`.
 */
const FIXTURE_PREFIX = 'demo-';

export function rekey(id: string): string {
  if (!id.startsWith(FIXTURE_PREFIX)) throw new Error(`Not a fixture id: ${id}`);
  return DEMO_ID_PREFIX + id.slice(FIXTURE_PREFIX.length);
}

export const rekeyAll = (ids: readonly string[]) => ids.map(rekey);

/** One document to write: a full path (even number of segments) and its data. */
export interface DemoWrite {
  path: string;
  data: Record<string, unknown>;
  /** Merge into an existing document instead of replacing it. */
  merge?: boolean;
}

/**
 * Client SDK `Timestamp`s (the fixtures use `firebase/firestore`) to native
 * `Date`s, recursively. An Admin write of a client Timestamp fails or stores a
 * plain map; a `Date` converts on write in any SDK copy (AGENTS.md gotcha 8).
 */
export function toNative(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return value;
  const v = value as { toMillis?: unknown; seconds?: unknown; nanoseconds?: unknown };
  if (typeof v.toMillis === 'function' && typeof v.seconds === 'number') {
    return new Date((v.toMillis as () => number)());
  }
  if (Array.isArray(value)) return value.map(toNative);
  return Object.fromEntries(Object.entries(value).map(([k, x]) => [k, toNative(x)]));
}

/**
 * Every fixture id that is still `demo-` anywhere in a write: in the path, or
 * as any string value. Must be empty.
 */
export function leftoverFixtureIds(writes: readonly DemoWrite[]): string[] {
  const bad = new Set<string>();
  const walk = (v: unknown) => {
    if (typeof v === 'string') {
      if (/(^|[/@])demo-(u|sp|s|room|track|post|spn|exh)-/.test(v) || v.startsWith(FIXTURE_PREFIX)) bad.add(v);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object' && !(v instanceof Date)) Object.values(v).forEach(walk);
  };
  for (const w of writes) {
    for (const seg of w.path.split('/')) if (seg.startsWith(FIXTURE_PREFIX)) bad.add(w.path);
    walk(w.data);
  }
  return [...bad];
}
