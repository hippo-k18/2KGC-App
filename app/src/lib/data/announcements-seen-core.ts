/**
 * "3 new" on Community's organizer row: how many announcements arrived after
 * the newest one this phone has shown in the list. Pure, so it can be tested
 * without storage.
 */

/** Announcements newer than `seenUpTo`. Never seen at all, every one is new. */
export function countNew(createdAtMs: readonly (number | null)[], seenUpTo: number | null): number {
  return createdAtMs.filter((ms) => ms != null && (seenUpTo == null || ms > seenUpTo)).length;
}

/**
 * The mark to keep once the list has been opened: the newest announcement in
 * it. Never moves backwards, so an announcement deleted from the top does not
 * make older ones new again.
 */
export function nextSeenMark(createdAtMs: readonly (number | null)[], current: number | null): number | null {
  let newest = current;
  for (const ms of createdAtMs) if (ms != null && (newest == null || ms > newest)) newest = ms;
  return newest;
}

/** `{ n } new` for the row, or '' when nothing is new. */
export function newLabel(count: number): string {
  return count > 0 ? `${count} new` : '';
}
