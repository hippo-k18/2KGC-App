/**
 * Every fixture document id starts with this prefix.
 *
 * Detail screens check it before opening a Firestore listener, and every write
 * path checks it before writing: a fixture id never reaches Firestore, so
 * nothing invented here can end up stored next to real data.
 */
export const FIXTURE_PREFIX = 'demo-';

export function isFixtureId(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.startsWith(FIXTURE_PREFIX);
}
