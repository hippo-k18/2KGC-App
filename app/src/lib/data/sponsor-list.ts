import { useMemo } from 'react';

import { mergeSponsorList, type SponsorEntry } from '@kgc/shared';

import { useSponsors } from '@/lib/data/directory';
import { useExhibitors } from '@/lib/data/exhibitors';
import { entryBooths, sponsorBands } from '@/lib/data/sponsor-list-core';

/**
 * Sponsors and exhibitors as one list (T523): the People tab's Sponsors
 * segment, the showcase, the venue map and the passport all read this, so a
 * sponsor flagged as an exhibitor is a stampable booth everywhere at once.
 *
 * Two listeners, the same two the screens held before the merge. The rules
 * that decide who is listed and who gets the Exhibitor tag are
 * `mergeSponsorList`'s, shared with the website; nothing here re-derives them.
 */
export function useSponsorList() {
  const {
    sponsors,
    byId: sponsorsById,
    tiers,
    isFixture: sampleSponsors,
    error: sponsorsError,
    loading: sponsorsLoading,
    retry: retrySponsors,
  } = useSponsors();
  const {
    exhibitors,
    isFixture: sampleExhibitors,
    error: exhibitorsError,
    loading: exhibitorsLoading,
    retry: retryExhibitors,
  } = useExhibitors();

  // `null` until the sponsors have answered, like every other list here. A
  // listing read that is slow or refused only costs the exhibitor-only band.
  const entries = useMemo<SponsorEntry[] | null>(
    () => (sponsors ? mergeSponsorList(sponsors, exhibitors ?? []) : null),
    [sponsors, exhibitors],
  );
  const bands = useMemo(() => sponsorBands(tiers, entries ?? []), [tiers, entries]);
  const booths = useMemo(() => entryBooths(entries ?? []), [entries]);

  return {
    entries,
    bands,
    booths,
    tiers,
    /** The full sponsor documents, for what an entry does not carry (offers, links). */
    sponsorsById,
    isFixture: sampleSponsors || sampleExhibitors,
    error: sponsorsError ?? exhibitorsError,
    loading: sponsorsLoading || exhibitorsLoading,
    retry: () => {
      retrySponsors();
      retryExhibitors();
    },
  };
}
