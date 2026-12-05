import { useMemo } from 'react';

import { migrateInterests } from '@kgc/shared';

import { FIXTURE_ATTENDEE_SAVED, FIXTURE_ATTENDEES } from '@/data/demo/attendees';
import { isFixtureId } from '@/data/demo/ids';
import { useAuth } from '@/lib/auth/auth-provider';
import { useDirectory } from '@/lib/data/directory';
import { useSourceModes } from '@/lib/data/app-content';
import { useBlocked } from '@/lib/data/safety';
import { useSavedSessions } from '@/lib/data/saved-sessions';
import { useSessions } from '@/lib/data/sessions';
import { candidatePool, POPULAR_REASON, rankSuggestions, type Suggestion } from '@/lib/data/suggestions-core';
import { useTracks } from '@/lib/data/tracks';

export type { Suggestion } from '@/lib/data/suggestions-core';

/**
 * "People you might want to meet", for the signed-in attendee.
 *
 * Every input is something this device already reads: the directory
 * projection, your own profile and saved sessions, the agenda and the track
 * list. Nothing here opens another person's `users/{uid}`; the ranking and its
 * reasons are in `suggestions-core.ts`.
 *
 * `null` while the directory has not loaded, so a screen can tell "still
 * loading" from "nobody to suggest".
 */
export function useSuggestions(limit?: number): {
  suggestions: Suggestion[] | null;
  retry: () => void;
} {
  const { user, profile } = useAuth();
  const { people, isFixture, retry } = useDirectory();
  const modes = useSourceModes();
  const { blocked } = useBlocked();
  const { saved } = useSavedSessions();
  const { sessions } = useSessions();
  const { tracks } = useTracks();

  const suggestions = useMemo(() => {
    if (!people) return null;
    const trackName = new Map(tracks.map((t) => [t.id, t.name]));
    const facts = (sessions ?? []).map((s) => ({
      id: s.id,
      // Tracks are compared with interests, so they go through the same
      // translation the interests did (T498): "Health Care" is now
      // "Healthcare & Life Sciences".
      trackNames: migrateInterests(
        s.trackIds?.length
          ? s.trackIds.map((id) => trackName.get(id)).filter((n): n is string => Boolean(n))
          : s.primaryTrackName
            ? [s.primaryTrackName]
            : [],
      ),
      tags: s.tags ?? [],
    }));
    const pool = candidatePool(
      people,
      isFixture,
      modes.directory,
      FIXTURE_ATTENDEES,
      (uid) => uid === user?.uid || blocked.has(uid),
    );
    return rankSuggestions({
      me: {
        uid: user?.uid ?? null,
        interests: migrateInterests(profile?.interests),
        title: profile?.title,
        saved,
      },
      myCompany: profile?.company,
      pool,
      sessions: facts,
      // Only the sample attendees have known saved sessions. A real person's
      // are private to them, and unknown is not the same as none.
      theirSaved: (uid) => (isFixtureId(uid) ? (FIXTURE_ATTENDEE_SAVED[uid] ?? null) : null),
      blocked,
      limit,
    });
  }, [people, isFixture, modes.directory, tracks, sessions, user?.uid, blocked, profile, saved, limit]);

  return { suggestions, retry };
}

/** The reason line for one person, when they are among your suggestions. */
export function useSuggestionReason(uid: string | undefined): string | null {
  const { suggestions } = useSuggestions();
  return useMemo(() => {
    if (!uid || !suggestions) return null;
    const hit = suggestions.find((s) => s.person.uid === uid);
    // "Popular with attendees" is about the crowd, not about you and them, so
    // it is not offered as a reason to meet somebody.
    return hit && hit.reason !== POPULAR_REASON ? hit.reason : null;
  }, [uid, suggestions]);
}
