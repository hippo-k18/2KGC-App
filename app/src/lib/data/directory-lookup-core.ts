/**
 * Which directory entries to fetch by id (T599).
 *
 * With the organizers' attendee-list switch off, the rules refuse a list of
 * `directory` but still answer a get by id. Screens that only need the names
 * of people they already know of (a thread, a post's author) then read those
 * entries one at a time, and this decides which ones: not already held and
 * fresh, not already on the way, not empty, and not a sample person.
 */
export interface LookupSlot {
  /** When the answer arrived, in epoch ms. */
  at: number;
}

/** How long an answer is trusted before it is read again. */
export const LOOKUP_TTL_MS = 10 * 60_000;

export function uidsToFetch(
  wanted: Iterable<string | null | undefined>,
  held: ReadonlyMap<string, LookupSlot>,
  inFlight: ReadonlySet<string>,
  nowMs: number,
  skip: (uid: string) => boolean = () => false,
): string[] {
  const out = new Set<string>();
  for (const uid of wanted) {
    if (!uid || inFlight.has(uid) || skip(uid)) continue;
    const slot = held.get(uid);
    if (slot && nowMs - slot.at < LOOKUP_TTL_MS) continue;
    out.add(uid);
  }
  return [...out];
}
