/**
 * Real data or the bundled sample, one switch per section (T503).
 *
 * Each section of the app has a mode. `sample` always shows the bundled sample
 * in `src/data/demo/`, whatever Firestore holds. `auto` shows the real
 * collection whenever it has rows and falls back to the sample only once the
 * server has confirmed it is empty. `real` never shows a sample.
 *
 * The modes come from `settings/appContent`, which the organizer sets on the
 * dashboard (Branding Center > App Branding > App content) and the app listens
 * to (`app-content.tsx`). With no document, or one that cannot be read, the
 * defaults in `@kgc/shared` (`APP_CONTENT_DEFAULTS`) apply: the programme
 * sections and Community on `sample`, because the 2027 programme is not
 * published and one stray real session must not replace the whole sample
 * programme. The directory defaults to `sample` too, at the owner's request,
 * so People shows the sample people and their photos; only `venue` is `auto`.
 *
 * The fallback is read-only by construction. Fixture ids all start with
 * `demo-` (`isFixtureId`), detail screens resolve them from the bundle instead
 * of Firestore, and every write path that could be handed one (saving a
 * session, bookmarking or messaging a person, stamping a booth, reacting to or
 * replying on a sample post) keeps it on the device or refuses it. Nothing
 * here is ever written to Firestore.
 *
 * A loading or failed read never falls back in `auto`. Loading would flash the
 * sample before the real rows arrive, and a failure would hide the error
 * banner behind convincing invented data, which is worse than either.
 */

import {
  APP_CONTENT_DEFAULTS,
  type AppContentMode,
  type AppContentSection,
  type AppContentSources,
} from '@kgc/shared';

export type FixtureSection = AppContentSection;

export type SourceMode = AppContentMode;

export type SourceModes = AppContentSources;

/** The built-in modes, used until (and unless) `settings/appContent` says otherwise. */
export const DATA_SOURCE: SourceModes = APP_CONTENT_DEFAULTS;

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
  if (mode === 'sample') return { data: fixture, isFixture: true };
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
  modes: SourceModes = DATA_SOURCE,
): FallbackResult<T> {
  return chooseSource(modes[section], real, status, fixture);
}

/**
 * The community board's rule, which differs from the other sections: real
 * posts are never hidden by a sample (T503b). People post on the board, so a
 * sample that replaced their posts would swallow every new topic.
 *
 * - `sample`: real posts first, then the read-only sample topics. While the
 *   real posts load, or if the read fails, the sample alone, so the board is
 *   never blank.
 * - `auto`: real posts first, then the sample, once the real read is ready;
 *   nothing while it loads, as `chooseSource` does.
 * - `real`: real posts only.
 */
export function chooseCommunity<T>(
  mode: SourceMode,
  real: T[] | null,
  status: ReadStatus,
  sample: T[],
): { data: T[] | null; hasSample: boolean; hasReal: boolean } {
  if (mode === 'sample' && (status !== 'ready' || real === null)) {
    return { data: sample, hasSample: sample.length > 0, hasReal: false };
  }
  if (mode === 'real' || status !== 'ready' || real === null) {
    return { data: real, hasSample: false, hasReal: (real?.length ?? 0) > 0 };
  }
  return { data: [...real, ...sample], hasSample: sample.length > 0, hasReal: real.length > 0 };
}
