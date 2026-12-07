import { useMemo } from 'react';
import { collection, query, where } from 'firebase/firestore';

import { COLLECTIONS, EVENT_ID, type SessionDoc, type WithId } from '@kgc/shared';

import { FIXTURE_SESSIONS } from '@/data/demo/agenda';
import { isFixtureId } from '@/data/demo/ids';
import { getDb } from '@/lib/firebase/client';
import { useSourceModes } from '@/lib/data/app-content';
import { withFallback } from '@/lib/data/fixture-fallback-core';
import { useCollection } from '@/lib/data/use-collection';

export type Session = WithId<SessionDoc>;

/**
 * Every published session for the event, live.
 *
 * The whole agenda is ~70 documents and a few hundred kilobytes, so it is
 * fetched once and filtered in memory. That buys three things a per-query
 * approach does not: filtering and search are instant, the screen keeps working
 * with no network once Firestore has cached it, and switching a track filter
 * costs nothing instead of a round trip on a saturated conference wifi.
 *
 * Subscribed rather than fetched because a room change made in the organizer
 * console has to reach a phone already looking at the agenda.
 *
 * ## `deletedAt`
 *
 * `SessionDoc.deletedAt` is the soft delete — a session is never hard-deleted,
 * because attendees have it saved and Firestore has no server-side cascade. The
 * website already discards those rows (`apps/web/src/lib/data.ts:201`) and so do
 * five places in the dashboard; this query did not, so the same programme read
 * two ways gave two different answers.
 *
 * **Nothing in the repository writes the field today** — every one of the six
 * references to it is a reader, checked across the whole tree, so no session is
 * currently hidden on the website and shown here. This is therefore a latent
 * divergence rather than a live bug, and it is fixed now precisely because it is
 * latent: the day something starts writing `deletedAt` — a delete button on the
 * dashboard is Wave 2 work — a cancelled session would quietly stay on every
 * phone in the room while the website stopped listing it, and the two surfaces
 * would disagree about what the programme is.
 *
 * Filtered in memory rather than in the query. Firestore has no "field is
 * absent" predicate: `where('deletedAt', '==', null)` matches an explicit null
 * and not a missing key, so as a query clause it would drop every session ever
 * written — which is all of them.
 */
export function useSessions() {
  const modes = useSourceModes();
  const { data, error, loading, status, retry } = useCollection<Session>(
    () =>
      query(
        collection(getDb(), COLLECTIONS.sessions),
        where('eventId', '==', EVENT_ID),
        where('status', '==', 'published'),
      ),
    [],
    (id, d) => ({ id, ...d }) as Session,
    // Sorted client-side: ordering in the query would need another composite
    // index for no benefit at this size. Coalesced because a session authored
    // without a start time would otherwise throw out of `localeCompare` and
    // cost the whole agenda, not just its own row.
    (a, b) => (a.startsAtLocal ?? '').localeCompare(b.startsAtLocal ?? ''),
    // Drawn from the phone's last copy on a cold start (T539).
    { snapshot: 'sessions' },
  );

  // `null` is preserved rather than collapsed to `[]`: every screen reading this
  // hook tells "nothing loaded" apart from "nothing to show", and filtering must
  // not turn the first into the second.
  //
  // In `sample` mode (the default until the 2027 programme is published) the
  // sample programme is all there is, with no real session mixed in. In `auto`
  // it stands in only once the server has said there are no published
  // sessions at all (`fixture-fallback-core.ts`).
  const { sessions, isFixture } = useMemo(() => {
    const live = data ? data.filter((s) => !s.deletedAt) : null;
    const chosen = withFallback('sessions', live, status, FIXTURE_SESSIONS, modes);
    return { sessions: chosen.data, isFixture: chosen.isFixture };
  }, [data, status, modes]);

  return { sessions, isFixture, error, loading: loading && !isFixture, retry };
}

/** Distinct days present in the agenda, in order. */
export function useDays(sessions: Session[] | null): string[] {
  return useMemo(() => {
    if (!sessions) return [];
    return [...new Set(sessions.map((s) => s.day))].sort();
  }, [sessions]);
}

export interface AgendaFilters {
  day: string | null;
  /**
   * Tracks to show; a session in any one of them passes. Empty means every
   * track, so "no filter" and "all ticked" never need telling apart.
   */
  trackIds: string[];
  search: string;
}

/**
 * Whether the search box holds a query, by the same rule `filterSessions` uses.
 *
 * Exported so the screen cannot disagree with the predicate about it. The day
 * strip's appearance and the wording of the empty state both hang off this
 * answer, and a screen that thought it was searching while the filter thought it
 * was not would show the cross-day chrome over a single day's results.
 */
export function isSearching(search: string): boolean {
  return search.trim().length > 0;
}

/**
 * Applies the filter bar to the loaded agenda.
 *
 * Search covers title, speaker names and room — Whova's own documented scope
 * ("search session name, location or speaker name"), and the three things people
 * actually type: "Hartmann", "SHACL" and "Bloomberg" should all find the same
 * session.
 *
 * **A query searches the whole agenda, not the selected day.** This is the one
 * place the day strip stops applying, and it is deliberate. On a five-day
 * programme a day-scoped search returns nothing four times out of five, and the
 * empty list is indistinguishable from "that person is not speaking at this
 * conference" — so an attendee who searches a speaker's name from Monday
 * concludes the session does not exist. It is the same failure as a filter you
 * have forgotten is on, which is the complaint the persistent track filter above
 * this was written to answer; scoping search to a day recreated it in the one
 * control where the user has no way to see the filter at all.
 *
 * Whova's own help text is silent on which days its search covers, so this is a
 * divergence only if Whova narrows — and it is the same class of documented
 * divergence as the persistent track filter. The screen pays for it by saying
 * what it searched: while a query is active the day strip is replaced by a line
 * naming the number of days and the track, and the no-results state names the
 * query and the scope.
 *
 * The track filter still applies during a search, because the header carries the
 * active tracks the whole time and so that narrowing is never invisible.
 *
 * Several tracks combine as "any of": somebody ticking Health Care and Finance
 * wants both programmes, not the few sessions tagged with both.
 */
export function filterSessions(sessions: Session[], f: AgendaFilters): Session[] {
  const needle = f.search.trim().toLowerCase();
  const day = needle ? null : f.day;
  return sessions.filter((s) => {
    if (day && s.day !== day) return false;
    if (f.trackIds.length && !(s.trackIds ?? []).some((t) => f.trackIds.includes(t))) return false;
    if (!needle) return true;
    return (
      s.title.toLowerCase().includes(needle) ||
      (s.speakerNames ?? []).some((n) => n.toLowerCase().includes(needle)) ||
      (s.roomName ?? '').toLowerCase().includes(needle)
    );
  });
}

/**
 * How many sessions each track holds, for the counts in the Tracks sheet.
 *
 * Counted over what the screen is showing apart from the track filter itself:
 * the selected day, or the whole agenda while a search is active (the same
 * scope `filterSessions` uses). So "Health Care (4)" means ticking it adds four
 * rows to the list in front of you. Counting the whole programme instead would
 * promise twelve and show four. A session in two tracks counts in both.
 */
export function countSessionsByTrack(
  sessions: Session[],
  scope: Pick<AgendaFilters, 'day' | 'search'>,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const s of filterSessions(sessions, { ...scope, trackIds: [] })) {
    for (const t of new Set(s.trackIds ?? [])) counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  return counts;
}

/**
 * What the header and empty states call the track selection: the one name, or
 * "2 tracks". `null` when no track is selected.
 */
export function tracksLabel(names: string[]): string | null {
  if (names.length === 0) return null;
  if (names.length === 1) return names[0];
  return `${names.length} tracks`;
}

/**
 * `2027-05-04` → `Tue 4 May`, without pulling in a formatter.
 *
 * A malformed day key yields `''` rather than a throw. Both formatters are
 * called from inside list renderers, where throwing does not blank one label —
 * it unmounts the screen. A missing time in one row is a cosmetic defect; an
 * agenda that will not render is not.
 */
export function formatDayTab(day: string): string {
  const [y, m, d] = (day ?? '').split('-').map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return '';
  // Constructed and read back as UTC, so the label never shifts with the
  // device's own zone — the day key is already event-local.
  const date = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(date.getTime())) return '';
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][date.getUTCDay()];
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1];
  if (!weekday || !month) return '';
  return `${weekday} ${d} ${month}`;
}

/** `2027-05-05` → `Wednesday 5 May`, or `''` when malformed. */
export function formatDayLong(day: string): string {
  const [y, m, d] = (day ?? '').split('-').map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return '';
  const date = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(date.getTime())) return '';
  const weekday = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][
    date.getUTCDay()
  ];
  const month = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ][m - 1];
  if (!weekday || !month) return '';
  return `${weekday} ${d} ${month}`;
}

/** Minutes past midnight of a `YYYY-MM-DDTHH:mm` wall clock, or null. */
function minutesOf(local: string): number | null {
  const time = (local ?? '').split('T')[1];
  if (!time) return null;
  const [h, min] = time.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(min)) return null;
  return h * 60 + min;
}

/** `2027-05-04T14:30` → `2:30`, the time column on a session row. */
export function formatClock(local: string): string {
  const m = minutesOf(local);
  if (m === null) return '';
  const h = Math.floor(m / 60);
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m % 60).padStart(2, '0')}`;
}

/** `45 min`, `1 hr`, `1 hr 30 min`; `''` when either end is missing or the range is not positive. */
export function formatDuration(startLocal: string, endLocal: string): string {
  const a = minutesOf(startLocal);
  const b = minutesOf(endLocal);
  if (a === null || b === null || b <= a) return '';
  const total = b - a;
  const h = Math.floor(total / 60);
  const min = total % 60;
  if (!h) return `${min} min`;
  return min ? `${h} hr ${min} min` : `${h} hr`;
}

/**
 * `8:30 to 9:15 AM`, or `11:30 AM to 12:15 PM` across noon. Falls back to the
 * start alone when the end is missing.
 */
export function formatTimeRange(startLocal: string, endLocal: string): string {
  const start = formatTime(startLocal);
  const end = formatTime(endLocal);
  if (!start) return '';
  if (!end) return start;
  const [startClock, startSuffix] = start.split(' ');
  const [, endSuffix] = end.split(' ');
  return startSuffix === endSuffix ? `${startClock} to ${end}` : `${start} to ${end}`;
}

/** `2027-05-04T14:30` → `2:30 PM`, or `''` when the wall clock is missing. */
export function formatTime(local: string): string {
  const time = (local ?? '').split('T')[1];
  if (!time) return '';
  const [h, min] = time.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(min)) return '';
  const suffix = h < 12 ? 'AM' : 'PM';
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(min).padStart(2, '0')} ${suffix}`;
}

/** A sample session by id, for the detail screen. `null` for real ids. */
export function fixtureSession(id: string | undefined): Session | null {
  return isFixtureId(id) ? (FIXTURE_SESSIONS.find((s) => s.id === id) ?? null) : null;
}
