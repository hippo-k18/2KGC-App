import { useCallback, useMemo } from 'react';

import { FIXTURE_COMMUNITY_PEOPLE } from '@/data/demo/community';
import { useAuth } from '@/lib/auth/auth-provider';
import { resolveAuthor, type Author } from '@/lib/data/community-byline-core';
import { useDirectory, type DirectoryEntry } from '@/lib/data/directory';
import { useDirectoryLookup } from '@/lib/data/directory-lookup';

/**
 * One way to name a post's or a reply's author on every community screen
 * (T541), so your own post carries the same byline as everyone else's.
 * Someone hidden from the directory stays unnamed, as before.
 */
export function useCommunityAuthors(): (uid: string | undefined) => Author | undefined {
  const { user, profile } = useAuth();
  const { people, hidden } = useDirectory();
  // With the attendee list switched off (T599), authors are read one by one.
  const lookup = useDirectoryLookup(hidden);
  const listed = useMemo(() => {
    const map = new Map<string, DirectoryEntry>();
    for (const p of people ?? []) map.set(p.uid, p);
    // Sample authors keep their names and photos even when the directory
    // shows real people (T503).
    for (const p of FIXTURE_COMMUNITY_PEOPLE) if (!map.has(p.uid)) map.set(p.uid, p);
    return map;
  }, [people]);
  const me = useMemo(() => (user ? { uid: user.uid, profile } : null), [user, profile]);
  return useCallback(
    (uid: string | undefined) => {
      if (uid && !listed.has(uid)) {
        const entry = lookup(uid);
        if (entry) return resolveAuthor(uid, me, new Map([[uid, entry]]));
      }
      return resolveAuthor(uid, me, listed);
    },
    [me, listed, lookup],
  );
}
