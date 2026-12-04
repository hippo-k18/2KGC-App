/**
 * Real data first, sample data only where a section has none.
 *
 * Each section of the app has one switch here. `auto` shows the real
 * Firestore collection whenever it has rows and falls back to the bundled
 * sample in `src/data/demo/` only once the server has confirmed the collection
 * is empty. `real` never shows a sample, and `fixture` always does (for
 * screenshots and rehearsals).
 *
 * The fallback is read-only by construction. Fixture ids all start with
 * `demo-` (`isFixtureId`), detail screens resolve them from the bundle instead
 * of Firestore, and every write path that could be handed one (saving a
 * session, bookmarking or messaging a person, stamping a booth) keeps it on
 * the device. Nothing here is ever written to Firestore.
 *
 * A loading or failed read never falls back. Loading would flash the sample
 * before the real rows arrive, and a failure would hide the error banner
 * behind convincing invented data, which is worse than either.
 */

export type FixtureSection =
  | 'sessions'
  | 'tracks'
  | 'speakers'
  | 'sponsors'
  | 'exhibitors'
  | 'directory'
  | 'venue';

export type SourceMode = 'auto' | 'real' | 'fixture';

/** The switch. One line per section. */
export const DATA_SOURCE: Record<FixtureSection, SourceMode> = {
  sessions: 'auto',
  tracks: 'auto',
  speakers: 'auto',
  sponsors: 'auto',
  exhibitors: 'auto',
  directory: 'auto',
  venue: 'auto',
};

export type ReadStatus = 'loading' | 'ready' | 'error';

export interface FallbackResult<T> {
  /** Same contract as `useCollection`: `null` while nothing has loaded. */
  data: T[] | null;
  /** True when `data` is the bundled sample rather than Firestore. */
  isFixture: boolean;
}

/**
 * Pick real rows or the sample for one section.
 *
 * Pure, so the rule is pinned by `fixture-fallback-core.test.ts` rather than
 * by reading a hook.
 */
export function chooseSource<T>(
  mode: SourceMode,
  real: T[] | null,
  status: ReadStatus,
  fixture: T[],
): FallbackResult<T> {
  if (mode === 'fixture') return { data: fixture, isFixture: true };
  if (mode === 'real') return { data: real, isFixture: false };
  if (status === 'ready' && real !== null && real.length === 0) {
    return { data: fixture, isFixture: true };
  }
  return { data: real, isFixture: false };
}

/** Convenience for hooks: the section's mode, then `chooseSource`. */
export function withFallback<T>(
  section: FixtureSection,
  real: T[] | null,
  status: ReadStatus,
  fixture: T[],
  modes: Record<FixtureSection, SourceMode> = DATA_SOURCE,
): FallbackResult<T> {
  return chooseSource(modes[section], real, status, fixture);
}
