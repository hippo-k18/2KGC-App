/**
 * The last good copy of a list, kept on the phone (T539, "stuff should also
 * load faster").
 *
 * The Firestore JS SDK keeps no persistent cache on React Native (it needs
 * IndexedDB), so every cold start waited for the network before Home, the
 * agenda or the people list had anything to draw. A list that opts in is now
 * drawn at once from its last delivered copy, then replaced by the live one
 * the moment it arrives. Per account and conference, and cleared on sign-out
 * (`sign-out-cleanup-core.ts`, prefix `kgc.snap.`).
 *
 * JSON has no Timestamp, so each one is stored as `{ __ts: [seconds, nanos] }`
 * and rebuilt on the way back.
 */

export const SNAPSHOT_PREFIX = 'kgc.snap.v1.';

/** Over this the copy is not kept: Android's AsyncStorage rows top out near 2 MB. */
export const SNAPSHOT_MAX_CHARS = 900_000;

export function snapshotKey(uid: string, name: string): string {
  return `${SNAPSHOT_PREFIX}${uid}.${name}`;
}

/** The list as stored text, or null when it is too large to keep. */
export function serialiseSnapshot(rows: readonly unknown[], savedAtMs: number): string | null {
  const text = JSON.stringify({ savedAtMs, rows }, function (this: Record<string, unknown>, key, value) {
    // `this[key]` is the value before its own `toJSON` ran.
    const raw = this[key] as { seconds?: unknown; nanoseconds?: unknown; toMillis?: unknown } | null;
    if (raw && typeof raw === 'object' && typeof raw.toMillis === 'function' && typeof raw.seconds === 'number') {
      return { __ts: [raw.seconds, raw.nanoseconds] };
    }
    return value;
  });
  return text.length > SNAPSHOT_MAX_CHARS ? null : text;
}

/**
 * The stored list, with every Timestamp rebuilt by `makeTimestamp`, or null
 * when nothing usable is stored.
 */
export function parseSnapshot<T>(
  raw: string | null,
  makeTimestamp: (seconds: number, nanoseconds: number) => unknown,
): { savedAtMs: number; rows: T[] } | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw, (_k, v) => {
      if (v && typeof v === 'object' && Array.isArray(v.__ts) && v.__ts.length === 2) {
        return makeTimestamp(Number(v.__ts[0]), Number(v.__ts[1]));
      }
      return v;
    }) as { savedAtMs?: unknown; rows?: unknown };
    if (!Array.isArray(parsed.rows) || typeof parsed.savedAtMs !== 'number') return null;
    return { savedAtMs: parsed.savedAtMs, rows: parsed.rows as T[] };
  } catch {
    return null;
  }
}
