import { useCallback, useMemo } from 'react';
import { collection, deleteDoc, doc, query, serverTimestamp, setDoc, where } from 'firebase/firestore';

import {
  COLLECTIONS,
  EVENT_ID,
  SUBCOLLECTIONS,
  type DirectoryDoc,
  type SpeakerDoc,
  type SponsorDoc,
  type WithId,
  groupSponsorsByTier,
  isSponsorListed,
  migrateInterests,
} from '@kgc/shared';

import { FIXTURE_SPEAKERS } from '@/data/demo/agenda';
import { FIXTURE_ATTENDEES } from '@/data/demo/attendees';
import { FIXTURE_SPONSORS } from '@/data/demo/sponsors';
import { isFixtureId } from '@/data/demo/ids';
import { getDb } from '@/lib/firebase/client';
import { useSourceModes } from '@/lib/data/app-content';
import { withFallback } from '@/lib/data/fixture-fallback-core';
import { useAuth } from '@/lib/auth/auth-provider';
import { useAppAccess } from '@/lib/data/app-access';
import { useEventSettings } from '@/lib/data/event-settings';
import { useCollection } from '@/lib/data/use-collection';
import { runWrite, type WriteResult } from '@/lib/data/write';
import { notePoints } from '@/lib/engagement/points-events';

export type DirectoryEntry = WithId<DirectoryDoc>;
export type Speaker = WithId<SpeakerDoc>;
export type Sponsor = WithId<SponsorDoc>;

/**
 * The attendee directory, loaded whole and searched in memory.
 *
 * At 1,000 attendees the projection is roughly 450 KB and about $0.30 of reads
 * for the entire event. In-memory search is sub-millisecond, matches on any
 * field, costs no round trip per keystroke, and needs no search service.
 * Typesense only starts to earn its keep above roughly 3,000–5,000 people.
 *
 * This used to claim the search "works offline once cached". It does not, and
 * the word was doing real damage: the Firebase JS SDK has no disk persistence on
 * React Native, so the cache is memory-only and dies with the process. What is
 * true is narrower and still worth having — once the listener has delivered, a
 * dropped connection does not empty the list or slow a keystroke, but a cold
 * start with no network has nothing to search.
 *
 * A hidden attendee has no `directory` document at all — the projection is
 * deleted when they opt out, rather than filtered here. Their data never
 * reaches the device, which is a stronger guarantee than any client-side filter.
 */
export function useDirectory() {
  const modes = useSourceModes();
  /*
   * T599: with the organizers' attendee-list switch off, the rules refuse this
   * query for everyone but organizers, so it is not opened at all, and the
   * copy kept on this phone is not shown either (the snapshot is read only
   * after a query is built). `hidden` tells the screens; names of people the
   * screen already knows of come from `useDirectoryLookup` instead.
   */
  const { attendeeListOpen } = useAppAccess();
  const { data, error, loading, status, retry } = useCollection<DirectoryEntry>(
    () =>
      attendeeListOpen
        ? query(collection(getDb(), COLLECTIONS.directory), where('eventId', '==', EVENT_ID))
        : null,
    [attendeeListOpen],
    // Interests in today's labels (T498): a listing saved before the list
    // changed still files under the right filter.
    (id, d) => {
      const entry = { id, ...d } as DirectoryEntry;
      return { ...entry, interests: migrateInterests(entry.interests) };
    },
    (a, b) => a.name.localeCompare(b.name),
    { snapshot: 'directory' },
  );
  const chosen = useMemo(
    () =>
      withFallback(
        'directory',
        data,
        status,
        [...FIXTURE_ATTENDEES].sort((a, b) => a.name.localeCompare(b.name)),
        modes,
      ),
    [data, status, modes],
  );
  if (!attendeeListOpen) {
    return { people: [] as DirectoryEntry[], isFixture: false, error: null, loading: false, retry, hidden: true };
  }
  return {
    people: chosen.data,
    isFixture: chosen.isFixture,
    error,
    loading: loading && !chosen.isFixture,
    retry,
    hidden: false,
  };
}

/**
 * The single call site for attendee search.
 *
 * Every screen goes through this, so the implementation can change — to
 * Typesense, or to a server call — without touching a line of UI.
 */
export function searchAttendees(
  people: DirectoryEntry[],
  search: string,
  interest: string | null,
): DirectoryEntry[] {
  const needle = search.trim().toLowerCase();
  return people.filter((p) => {
    if (interest && !(p.interests ?? []).includes(interest)) return false;
    if (!needle) return true;
    return (
      p.name.toLowerCase().includes(needle) ||
      (p.company ?? '').toLowerCase().includes(needle) ||
      (p.title ?? '').toLowerCase().includes(needle)
    );
  });
}

/** Interests present in the directory, for the filter row. */
export function useInterests(people: DirectoryEntry[] | null): string[] {
  return useMemo(() => {
    if (!people) return [];
    const counts = new Map<string, number>();
    for (const p of people) {
      for (const i of p.interests ?? []) counts.set(i, (counts.get(i) ?? 0) + 1);
    }
    // Commonest first: a filter row nobody can reach the end of is a filter row
    // nobody uses.
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([i]) => i);
  }, [people]);
}

export function useSpeakers() {
  const modes = useSourceModes();
  const { data, error, loading, status, retry } = useCollection<Speaker>(
    /*
     * `unlisted == false` is required by the rules (T252): a speaker accepted
     * through the call for papers and not announced yet is not readable here
     * at all. Two equality filters, so no composite index is needed.
     */
    () =>
      query(
        collection(getDb(), COLLECTIONS.speakers),
        where('eventId', '==', EVENT_ID),
        where('unlisted', '==', false),
      ),
    [],
    (id, d) => ({ id, ...d }) as Speaker,
    (a, b) => a.name.localeCompare(b.name),
    { snapshot: 'speakers' },
  );
  const chosen = useMemo(
    () =>
      withFallback(
        'speakers',
        data,
        status,
        [...FIXTURE_SPEAKERS].sort((a, b) => a.name.localeCompare(b.name)),
        modes,
      ),
    [data, status, modes],
  );
  return {
    speakers: chosen.data,
    isFixture: chosen.isFixture,
    error,
    loading: loading && !chosen.isFixture,
    retry,
  };
}

/**
 * Sponsors in tier order, with the tier groups the People tab draws bands from.
 *
 * Tier order is a commercial commitment, not alphabetical. The order and the
 * tier names are the list the organizer keeps on the dashboard's Sponsor
 * Tiering (`useEventSettings().tiers`), grouped by the same
 * `groupSponsorsByTier` the website uses. Sorted here rather than in the
 * listener's comparator so a reordered tier list re-sorts without a new read.
 */
export function useSponsors() {
  const modes = useSourceModes();
  const { tiers } = useEventSettings();
  const { data: real, error, loading, status, retry } = useCollection<Sponsor>(
    () => query(collection(getDb(), COLLECTIONS.sponsors), where('eventId', '==', EVENT_ID)),
    [],
    (id, d) => ({ id, ...d }) as Sponsor,
    undefined,
    { snapshot: 'sponsors' },
  );
  const chosen = useMemo(
    () => withFallback('sponsors', real, status, FIXTURE_SPONSORS, modes),
    [real, status, modes],
  );
  const data = useMemo(() => chosen.data?.filter(isSponsorListed) ?? null, [chosen.data]);
  const groups = useMemo(() => groupSponsorsByTier(tiers, data ?? []), [tiers, data]);
  const sponsors = useMemo(() => (data ? groups.flatMap((g) => g.sponsors) : data), [data, groups]);
  // For the "Sponsored by" chips: one map per screen, looked up per row.
  const byId = useMemo(() => new Map((data ?? []).map((s) => [s.id, s])), [data]);
  return {
    sponsors,
    groups,
    byId,
    tiers,
    isFixture: chosen.isFixture,
    error,
    loading: loading && !chosen.isFixture,
    retry,
  };
}

/**
 * Bookmarked attendees — Whova's star on a directory row.
 *
 * `users/{uid}/savedContacts/{contactUid}`, keyed by the person rather than an
 * auto id, so bookmarking twice is idempotent and "is this bookmarked?" is a set
 * membership test instead of a query. The model and the security rule for this
 * both already existed; only the seam was missing, which is why the star could
 * not be drawn.
 *
 * Private by construction: the rule permits only the owner to read or write the
 * subcollection, so who you bookmarked is not visible to the person bookmarked.
 */
export function useSavedContacts() {
  const { user } = useAuth();

  const { data, error } = useCollection<string>(
    () =>
      collection(
        getDb(),
        COLLECTIONS.users,
        user?.uid ?? '_',
        SUBCOLLECTIONS.savedContacts,
      ),
    [user?.uid],
    (id) => id,
  );

  const saved = useMemo(() => new Set(data ?? []), [data]);

  const toggle = useCallback(
    async (contactUid: string): Promise<WriteResult> => {
      if (!user) return { ok: false, error: new Error('Not signed in') };
      // A sample person (T503) is never written to Firestore; the profile
      // screen does not offer the star for one, and this is the second lock.
      if (isFixtureId(contactUid)) {
        return { ok: false, error: new Error('Sample people cannot be bookmarked.') };
      }
      const ref = doc(
        getDb(),
        COLLECTIONS.users,
        user.uid,
        SUBCOLLECTIONS.savedContacts,
        contactUid,
      );
      return saved.has(contactUid)
        ? runWrite('remove bookmark', () => deleteDoc(ref))
        : runWrite('bookmark attendee', () =>
            setDoc(ref, { contactUid, savedAt: serverTimestamp() }),
          ).then((r) => {
            if (r.ok) notePoints('connection');
            return r;
          });
    },
    [user, saved],
  );

  return { saved, error, toggle, isSaved: (uid: string) => saved.has(uid) };
}

/** A sample sponsor, speaker or attendee by id, for the detail screens. */
export function fixtureSponsor(id: string | undefined): Sponsor | null {
  return isFixtureId(id) ? (FIXTURE_SPONSORS.find((s) => s.id === id) ?? null) : null;
}
export function fixtureSpeaker(id: string | undefined): Speaker | null {
  return isFixtureId(id) ? (FIXTURE_SPEAKERS.find((s) => s.id === id) ?? null) : null;
}
export function fixtureAttendee(uid: string | undefined): DirectoryEntry | null {
  return isFixtureId(uid) ? (FIXTURE_ATTENDEES.find((p) => p.id === uid) ?? null) : null;
}
