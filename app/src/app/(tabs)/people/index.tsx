import { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useLocalSearchParams, useRouter } from 'expo-router';

import type { SponsorEntry } from '@kgc/shared';

import { canMessagePerson, directMessageRoute } from '@/lib/data/dm-core';

import { DECORATIVE, webSlop } from '@/components/a11y';
import { Avatar } from '@/components/avatar';
import { DataError } from '@/components/data-error';
import { EmptyState } from '@/components/empty-state';
import { DropdownFilter } from '@/components/dropdown-filter';
import { Chevron, Icon } from '@/components/icon';
import { SponsorLogo } from '@/components/sponsor-logo';
import { ExhibitorTag } from '@/components/sponsors/exhibitor-tag';
import { Text } from '@/components/text';
import { groupEdge } from '@/components/list-row';
import { MessagesButton } from '@/components/messages-button';
import { RoundIconButton } from '@/components/round-button';
import { SegmentedControl } from '@/components/segmented-control';
import { SAMPLE_NOTE, TabHeader } from '@/components/tab-header';
import { useCollapsingTitle } from '@/hooks/use-collapsing-title';
import { usePullToRefresh } from '@/hooks/use-pull-to-refresh';
import { HAIRLINE, HIT_TARGET, Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  searchAttendees,
  useDirectory,
  useSavedContacts,
  useInterests,
  useSpeakers,
  type DirectoryEntry,
  type Speaker,
} from '@/lib/data/directory';
import { useBlocked } from '@/lib/data/safety';
import { searchSponsorEntries, sponsorBands } from '@/lib/data/sponsor-list-core';
import { useSponsorList } from '@/lib/data/sponsor-list';
import { useAuth } from '@/lib/auth/auth-provider';
import { useAppAccess } from '@/lib/data/app-access';
import { SuggestedSection } from '@/components/suggested-people';
import { useSuggestions } from '@/lib/data/suggestions';

/**
 * Three. Exhibitors had a segment of their own until T523; they are in the
 * Sponsors list now, with an "Exhibitor" tag, because to somebody in the hall a
 * company with a stand is one company whatever it paid for.
 */
const SEGMENTS = ['Attendees', 'Speakers', 'Sponsors'] as const;

/** Above the attendee list: everyone, or only the people you bookmarked. */
const SHOW = ['Everyone', 'Bookmarked'] as const;

/**
 * `?segment=` values the home grid pushes, and the index each opens on.
 *
 * A table rather than a chain of comparisons, so adding a segment is one line in
 * two places instead of one line and a ternary that silently keeps working while
 * pointing at the wrong tab.
 */
/** Search placeholder per directory. */
const PLACEHOLDERS = [
  'Name, company or interest',
  'Search speakers',
  'Search sponsors or booth number',
] as const;

const SEGMENT_FOR_PARAM: Record<string, number> = {
  attendees: 0,
  speakers: 1,
  sponsors: 2,
  // Old links and tiles still open the list exhibitors are now part of.
  exhibitors: 2,
};

/**
 * What an empty segment means, per segment.
 *
 * All three share one title — "Not inputted yet", the phrase the organizer
 * dashboard uses for a collection nobody has filled in, so the two surfaces
 * describe the same state in the same words. The *sentence* under it still
 * differs per segment, and that is the part that carries the meaning: one shared
 * line — "Attendees appear here as they join and opt in" — used to be shown
 * under all of them, so an empty exhibitor hall explained itself as an attendee
 * privacy setting.
 */
const EMPTY = [
  'No attendees in the directory yet.',
  'No speakers yet.',
  'No sponsors yet.',
] as const;

/**
 * Avatar in a directory row.
 *
 * 44, matching the list-row default — it was 52, which with 16pt of padding
 * above and below made an 84pt row, half again as tall as the one Whova draws.
 * (The comment here used to say "larger than the 44pt list-row default", which
 * this value now contradicts.)
 */
const ROW_AVATAR = 44;
/**
 * Slop around the bookmark star and "Say Hi", the two controls stacked at the
 * right of a directory row.
 *
 * The star is a 20pt glyph, so it needs 12 on every side to reach 44; "Say Hi"
 * is 28 tall, so it needs 8. Nothing on its left: the row's own target ends
 * where this column begins, and slop reaching back over it would swallow taps
 * meant for the name beside it.
 *
 * The two sums also set `ROW_ACTION_GAP` below: 12 under the star and 8 over
 * "Say Hi" is 20, and any gap smaller than that has one target lying on the
 * other.
 */
/** The Say hi pill. `hitSlop` takes it to HIT_TARGET. */
const SAY_HI_HEIGHT = 32;
/**
 * One item in the flattened directory list. `index` rows are the sponsor tier
 * bands and the attendee count line; the attendee list itself has no A to Z
 * bands or rail since T480 (the owner found the rail laid out badly).
 */
type Row =
  | { kind: 'index'; key: string; letter: string }
  | { kind: 'attendee'; key: string; person: DirectoryEntry }
  | { kind: 'speaker'; key: string; speaker: Speaker }
  | { kind: 'sponsor'; key: string; entry: SponsorEntry }
  | { kind: 'showcase'; key: string };

/**
 * People — attendees, speakers and sponsors (exhibitors among them) as segments of one tab.
 *
 * Whova scatters these across four places, three of which are behind a tile grid
 * most attendees never open. They are the same question — "who is here?" — so
 * they belong behind one control.
 *
 * The layout is Whova's Attendees screen: blue header with the search field in
 * it, a "Browse attendees by" chip row, a count heading, then rows of avatar,
 * name, affiliation and category tags. No A to Z rail (removed in T480).
 *
 * ## What is deliberately not here
 *
 * **Whova's red "Recommended" badge.** Suggestions are a section above the
 * list ("Suggested for you", ranked in `suggestions-core.ts`), not a filter
 * chip with a count that nags.
 *
 * **Location.** `DirectoryDoc` carries name, title, company, photo and
 * interests, and nothing else; Whova's third grey line has no field behind it.
 *
 * "Say Hi" *is* here, because it is real: it opens the 1:1 thread with that
 * attendee, whose id is derived from the two uids and needs no lookup.
 */
export default function PeopleScreen() {
  const collapse = useCollapsingTitle();
  const colors = useTheme();
  const router = useRouter();
  const { user, profile } = useAuth();
  // The organizers' event-wide switch. Off, every Say Hi goes with it, because
  // the rules refuse the thread it would open.
  const { messagingEnabled, contactSharingEnabled } = useAppAccess();
  /**
   * Which segment to open on, from `?segment=attendees|speakers|sponsors`
   * (`exhibitors` still works and opens Sponsors).
   *
   * The home grid has separate Speakers, Sponsors and Attendees tiles, and all
   * three used to `router.push('/people')` — so two of the three took you
   * somewhere other than the thing you had just tapped, and the only clue was a
   * segmented control you then had to notice and change.
   *
   * It is the initial value, and it is also applied whenever a new one arrives,
   * because the tab stays mounted: once People had been visited, a tile pushed
   * `?segment=speakers` into the screen that already existed and the initial
   * value was never read again, so every tile opened Attendees (T442). After
   * applying it the param is cleared, so the same tile tapped twice in a row
   * still counts as a change, and the control owns the state in between: a tab
   * switched by hand does not jump back on a re-render.
   */
  const { segment: segmentParam } = useLocalSearchParams<{ segment?: string }>();
  const [segment, setSegment] = useState(SEGMENT_FOR_PARAM[segmentParam ?? ''] ?? 0);
  const [search, setSearch] = useState('');
  /** Ticked interests. Empty means everyone; several means any of them. */
  const [picked, setPicked] = useState<string[]>([]);
  const listRef = useRef<FlatList<Row>>(null);
  // Applied during render, React's pattern for state that follows a prop, so
  // the first frame already shows the right segment.
  const [appliedParam, setAppliedParam] = useState(segmentParam);
  if (segmentParam !== appliedParam) {
    setAppliedParam(segmentParam);
    const next = SEGMENT_FOR_PARAM[segmentParam ?? ''];
    if (next !== undefined) {
      setSegment(next);
      setPicked([]);
    }
  }
  useEffect(() => {
    if (segmentParam === undefined) return;
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
    router.setParams({ segment: undefined });
  }, [segmentParam, router]);

  const {
    people: allPeople,
    isFixture: samplePeople,
    loading,
    error: peopleError,
    retry: retryPeople,
    // T599: the organizers turned the attendee list off. Speakers and
    // sponsors stay; the Attendees segment says so instead of listing.
    hidden: listHidden,
  } = useDirectory();
  // People I blocked are left out of the list. Their profile still opens from a
  // link, which is where Unblock lives.
  const { blocked } = useBlocked();
  const people = useMemo(
    () => (allPeople ? allPeople.filter((p) => !blocked.has(p.uid)) : allPeople),
    [allPeople, blocked],
  );
  const { isSaved } = useSavedContacts();
  // "Suggested for you" above the attendee list (suggestions-core.ts).
  const { suggestions } = useSuggestions(3);
  // Whova's "Bookmarked" chip. Real, because the bookmark itself is real.
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);
  const {
    speakers,
    isFixture: sampleSpeakers,
    loading: speakersLoading,
    error: speakersError,
    retry: retrySpeakers,
  } = useSpeakers();
  const {
    entries: sponsorEntries,
    sponsorsById,
    tiers,
    isFixture: sampleSponsors,
    loading: sponsorsLoading,
    error: sponsorsError,
    retry: retrySponsors,
  } = useSponsorList();

  // One segment is visible at a time, and each reads a different collection, so
  // the error belongs to the segment rather than to the screen. Showing the
  // directory's failure while Sponsors is selected would be reporting on a query
  // nobody is looking at.
  //
  // Indexed by segment rather than chained, so a new segment is one line here
  // rather than a ternary that keeps working while pointing at the wrong list.
  const sources = [
    { error: peopleError, retry: retryPeople, subject: 'the attendee list', loading },
    { error: speakersError, retry: retrySpeakers, subject: 'the speaker list', loading: speakersLoading },
    { error: sponsorsError, retry: retrySponsors, subject: 'the sponsor list', loading: sponsorsLoading },
  ];
  const {
    error: segmentError,
    retry: retrySegment,
    subject: segmentSubject,
    loading: segmentLoading,
  } = sources[segment];
  // Only the segment on screen, for the same reason.
  const { refreshControl } = usePullToRefresh([retrySegment]);
  const interests = useInterests(people);

  const visiblePeople = useMemo(() => {
    if (!people) return [];
    const found = searchAttendees(people, search, null);
    // Applied after the search seam rather than inside it: bookmarks are a
    // per-user overlay on the directory, not a property of it, and
    // `searchAttendees` has to stay the one swappable implementation. The
    // interest filter is here too because it is multi-select (anyone with
    // any ticked interest) and the seam takes one.
    return found.filter(
      (p) =>
        (!bookmarkedOnly || isSaved(p.uid)) &&
        (!picked.length || (p.interests ?? []).some((i) => picked.includes(i))),
    );
  }, [people, search, picked, bookmarkedOnly, isSaved]);

  /**
   * The Interests dropdown: every interest in the directory, commonest first,
   * each with how many people in the current view (everyone or bookmarked)
   * list it. It replaced a sideways chip row that only showed the first few.
   */
  const interestOptions = useMemo(() => {
    const tally = new Map<string, number>();
    for (const p of people ?? []) {
      if (bookmarkedOnly && !isSaved(p.uid)) continue;
      for (const i of p.interests ?? []) tally.set(i, (tally.get(i) ?? 0) + 1);
    }
    return interests.map((i) => ({ id: i, label: i, count: tally.get(i) ?? 0 }));
  }, [people, interests, bookmarkedOnly, isSaved]);

  const visibleSpeakers = useMemo(() => {
    const n = search.trim().toLowerCase();
    return (speakers ?? []).filter(
      (s) => !n || s.name.toLowerCase().includes(n) || (s.company ?? '').toLowerCase().includes(n),
    );
  }, [speakers, search]);

  // Name or booth number (`searchSponsorEntries`).
  const visibleSponsors = useMemo(
    () => searchSponsorEntries(sponsorEntries ?? [], search),
    [sponsorEntries, search],
  );

  /**
   * The flat list.
   *
   * Attendees are sorted by name (`useDirectory`) under one count line.
   * Speakers are few enough to scroll. Sponsors are ordered by tier, and the
   * exhibitors that are not sponsors come last, by booth number, which is the
   * order somebody walking the hall is already in.
   */
  const { rows } = useMemo(() => {
    if (segment === 1) {
      return {
        rows: visibleSpeakers.map<Row>((s) => ({ kind: 'speaker', key: s.id, speaker: s })),
      };
    }
    if (segment === 2) {
      // One band per tier, in the order and under the names the organizer set on
      // the dashboard. The band is the attendee list's letter band, reused.
      // The showcase banner leads the segment while there is anything to show.
      const out: Row[] = visibleSponsors.length ? [{ kind: 'showcase', key: 'showcase' }] : [];
      const bands = sponsorBands(tiers, visibleSponsors);
      for (const g of bands.tiers) {
        out.push({ kind: 'index', key: `tier-${g.tier.id}`, letter: g.tier.name });
        for (const e of g.sponsors) out.push({ kind: 'sponsor', key: e.id, entry: e });
      }
      if (bands.exhibitors.length) {
        out.push({ kind: 'index', key: 'exhibitors', letter: 'Exhibitors' });
        for (const e of bands.exhibitors) out.push({ kind: 'sponsor', key: e.id, entry: e });
      }
      return { rows: out };
    }

    // Sorted by name, under one count line, as one card.
    if (!visiblePeople.length) return { rows: [] as Row[] };
    const n = visiblePeople.length;
    const within =
      picked.length === 1 ? ` in ${picked[0]}` : picked.length > 1 ? ` in ${picked.length} interests` : '';
    const label = `${n} ${n === 1 ? 'attendee' : 'attendees'}${within}`;
    return {
      rows: [
        { kind: 'index', key: 'count', letter: label } as Row,
        ...visiblePeople.map<Row>((person) => ({ kind: 'attendee', key: person.id, person })),
      ],
    };
  }, [segment, visiblePeople, visibleSpeakers, visibleSponsors, tiers, picked]);

  /**
   * Changing what the list *is* has to return it to the top. Without this,
   * switching from a scrolled-to-the-Zs attendee list to Speakers keeps the
   * offset and opens on the last four names, which reads as a broken screen.
   */
  const toTop = () => listRef.current?.scrollToOffset({ offset: 0, animated: false });
  /**
   * For a search keystroke: with the title collapsed, going to 0 sprang it
   * open and dropped the field being typed in by the header's height (T574).
   * Stop at the collapse distance instead, which keeps the title shut.
   */
  const toSearchTop = () => {
    const collapsed = collapse.enabled.value === 1 && collapse.offset.value >= collapse.distance.value;
    listRef.current?.scrollToOffset({ offset: collapsed ? collapse.distance.value : 0, animated: false });
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <TabHeader
        collapse={collapse}
        title="People"
        note={
          [samplePeople, sampleSpeakers, sampleSponsors][segment] ? SAMPLE_NOTE : undefined
        }
        trailing={
          // T563: Scan sits beside Messages, as Whova's People tab has it.
          <View style={{ flexDirection: 'row', gap: Spacing.sm }}>
            {/* Gone with contact sharing off (T599): it would only refuse. */}
            {contactSharingEnabled ? (
              <RoundIconButton
                icon="qrcode.viewfinder"
                label="Scan a contact code"
                onPress={() => router.push({ pathname: '/scan', params: { mode: 'connect' } })}
              />
            ) : null}
            {messagingEnabled ? <MessagesButton from="people" /> : null}
          </View>
        }
        segments={{
          options: SEGMENTS,
          value: segment,
          label: 'Directory',
          onChange: (next) => {
            setSegment(next);
            setPicked([]);
            toTop();
          },
        }}
        search={{
          value: search,
          onChangeText: (next) => {
            setSearch(next);
            toSearchTop();
          },
          placeholder: PLACEHOLDERS[segment],
        }}>
        {segment === 0 && !listHidden ? (
          // Everyone or Bookmarked, and which interests. Was one sideways row
          // of chips that ran off the right edge (T491).
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: Spacing.sm,
              paddingHorizontal: Layout.cardGutter,
              paddingTop: 12,
            }}>
            <SegmentedControl
              options={SHOW}
              value={bookmarkedOnly ? 1 : 0}
              stretch={false}
              label="Show"
              onChange={(next) => {
                setBookmarkedOnly(next === 1);
                toTop();
              }}
            />
            {interests.length ? (
              <View style={{ flexShrink: 1 }}>
                <DropdownFilter
                  testID="people-interests"
                  options={interestOptions}
                  selected={picked}
                  onChange={(next) => {
                    setPicked(next);
                    toTop();
                  }}
                  allLabel="All interests"
                  noun="Interests"
                  countNoun={['attendee', 'attendees']}
                />
              </View>
            ) : null}
          </View>
        ) : null}
      </TabHeader>

      <View style={{ flex: 1 }}>
        <Animated.FlatList
          {...collapse.scrollProps}
          ref={listRef}
          data={rows}
          refreshControl={refreshControl}
          // The tab bar floats over the screen on iOS 26+, and iOS only insets
          // the first scroll view it finds, which here is not this one.
          contentInsetAdjustmentBehavior="automatic"
          keyExtractor={(row) => row.key}
          // `flexGrow`, so searching for nonsense centres "No matches" in the
          // list rather than leaving 286pt of void under it.
          contentContainerStyle={{ flexGrow: 1, paddingBottom: Spacing.xxl }}
          renderItem={({ item, index }) => {
            if (item.kind === 'index') return <IndexHeader letter={item.letter} />;
            if (item.kind === 'showcase') {
              return <ShowcaseBanner onPress={() => router.push('/people/sponsors')} />;
            }

            // First and last of its band: each letter or tier is one card.
            const first = index === 0 || rows[index - 1]?.kind === 'index';
            const last = index === rows.length - 1 || rows[index + 1]?.kind === 'index';

            if (item.kind === 'speaker') {
              const s = item.speaker;
              return (
                <DirectoryRow
                  name={s.name}
                  photoURL={s.photoURL}
                  company={s.company}
                  seed={s.id}
                  lines={[[s.title, s.company].filter(Boolean).join(', ')]}
                  tags={
                    s.sessionIds?.length
                      ? [`${s.sessionIds.length} session${s.sessionIds.length > 1 ? 's' : ''}`]
                      : []
                  }
                  onPress={
                    // A speaker who also holds a ticket gets the richer attendee
                    // card — it carries their interests and a Message button,
                    // neither of which exists for someone with no account. Every
                    // other speaker gets the speaker screen, which reads the
                    // `speakers` document directly. None of the forty-five seeded
                    // speakers has a `userId`, so before that second route
                    // existed this whole segment was inert.
                    s.userId
                      ? () => router.push({ pathname: '/people/[uid]', params: { uid: s.userId! } })
                      : () => router.push({ pathname: '/people/speaker/[id]', params: { id: s.id } })
                  }
                  first={first}
                  last={last}
                />
              );
            }

            if (item.kind === 'sponsor') {
              const e = item.entry;
              return (
                <DirectoryRow
                  name={e.name}
                  logoURL={e.logoURL}
                  logoId={e.id}
                  // No tier here: the band above the row is the tier, under the
                  // organizer's own name for it, and printing it again put
                  // "Platinum" three times in the first six centimetres. The
                  // Exhibitor tag is what the band cannot say.
                  lines={[
                    e.booth ? `Booth ${e.booth}` : undefined,
                    // An exhibitor that is not a sponsor has no offers; its
                    // description is what tells somebody whether to walk over.
                    e.kind === 'exhibitor' ? e.description : undefined,
                  ]}
                  tags={sponsorsById.get(e.id)?.offers?.slice(0, 2) ?? []}
                  exhibitor={e.exhibitor}
                  onPress={() =>
                    e.kind === 'sponsor'
                      ? router.push({ pathname: '/people/sponsor/[id]', params: { id: e.id } })
                      : router.push({ pathname: '/people/exhibitor/[id]', params: { id: e.id } })
                  }
                  first={first}
                  last={last}
                />
              );
            }

            const p = item.person;
            const isMe = p.uid === user?.uid;
            return (
              <DirectoryRow
                name={isMe ? `${p.name} (you)` : p.name}
                photoURL={p.photoURL}
                company={p.company}
                seed={p.uid}
                avatarInterests={p.interests}
                lines={[[p.title, p.company].filter(Boolean).join(', ')]}
                tags={p.interests ?? []}
                onPress={() => router.push({ pathname: '/people/[uid]', params: { uid: p.uid } })}
                onSayHi={
                  // A sample person's conversation stays on this phone (T509).
                  user && canMessagePerson({ me: user.uid, other: p.uid, messagingEnabled, blocked: false })
                    ? // Pushing out of the tab group into `messages` hoists the
                      // params onto the root-level `messages` route as well as
                      // the leaf, so expo-router serialises the id twice:
                      // `/messages/<id>?threadId=<id>&to=<uid>`. Spelling the
                      // path out by hand does not avoid it — the URL is rebuilt
                      // from the navigation state, not from what was pushed —
                      // and both copies parse to the same value, so this stays
                      // in the form the router documents.
                      () =>
                        router.push({
                          pathname: '/messages/[threadId]',
                          params: directMessageRoute(user.uid, p.uid).params,
                        })
                    : undefined
                }
                sayHiName={p.name}
                first={first}
                last={last}
              />
            );
          }}
          ListHeaderComponent={
            // Only on the plain attendee list: under a search or a filter the
            // list is an answer to a question, and suggestions are not.
            segment === 0 && !listHidden && !search && !picked.length && !bookmarkedOnly ? (
              <SuggestedSection
                suggestions={suggestions}
                onSeeAll={() => router.push('/people/suggested')}
              />
            ) : null
          }
          ListEmptyComponent={
            // The error branch comes first, and it is the reason this component
            // exists in its current shape: "Nobody here yet — attendees appear
            // here as they join and opt in" is what a `permission-denied` on the
            // directory used to render, which is a confident, false, reassuring
            // account of a thousand-person conference.
            segment === 0 && listHidden ? (
              <EmptyState
                icon="person.2"
                title="Attendee list is off"
                message="The organizers have turned off the attendee list for this event."
              />
            ) : segmentError ? (
              <DataError
                error={segmentError}
                subject={segmentSubject}
                onRetry={retrySegment}
              />
            ) : segmentLoading ? null : (
              <EmptyState
                icon={segment === 2 ? 'storefront' : 'person.2'}
                // A query the attendee typed is not an empty collection, so it
                // keeps its own answer — see `data-error.tsx` for the third
                // state these three must never be folded into.
                title={
                  search || picked.length
                    ? 'No matches'
                    : bookmarkedOnly && segment === 0
                      ? 'No bookmarks yet'
                      : 'Not inputted yet'
                }
                message={
                  search || picked.length
                    ? 'Try another search.'
                    : bookmarkedOnly && segment === 0
                      ? undefined
                    : EMPTY[segment]
                }
              />
            )
          }
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        />

      </View>
    </View>
  );
}

/**
 * One person, sponsor or exhibitor as a row in a grouped card: a 44pt avatar
 * or logo, the name, one line of role and company, up to two interest tags
 * on `tagFill`, and a "Say hi" pill on the right for an attendee you can
 * message. Rows draw their share of the card through `first`/`last`.
 *
 * The body and the pill are siblings, not nested, so neither platform has to
 * guess which of two overlapping targets a tap belongs to; the pressed fill is
 * lifted to the row they share. Every text box grows with Dynamic Type.
 */
function DirectoryRow({
  name,
  photoURL,
  company,
  seed,
  avatarInterests,
  logoURL,
  logoId,
  lines,
  tags,
  exhibitor,
  onPress,
  onSayHi,
  sayHiName,
  first,
  last,
}: {
  name: string;
  photoURL?: string;
  company?: string;
  /** The uid or speaker id the graph avatar is drawn from. */
  seed?: string;
  avatarInterests?: string[];
  logoURL?: string;
  /** Sponsor or exhibitor id: sample ones carry a bundled logo instead of a URL. */
  logoId?: string;
  lines: (string | undefined)[];
  tags: string[];
  /** Draws the "Exhibitor" pill ahead of the tags (T523). */
  exhibitor?: boolean;
  onPress?: () => void;
  onSayHi?: () => void;
  sayHiName?: string;
  first?: boolean;
  last?: boolean;
}) {
  const colors = useTheme();
  const shown = tags.slice(0, 2);
  const extra = tags.length - shown.length;
  const detail = lines.filter(Boolean) as string[];
  const [pressed, setPressed] = useState(false);
  const slop = (HIT_TARGET - SAY_HI_HEIGHT) / 2;

  const main = (
    <>
      {logoURL === undefined && logoId === undefined ? (
        <Avatar
          name={name}
          photoURL={photoURL}
          company={company}
          size={ROW_AVATAR}
          seed={seed}
          interests={avatarInterests}
        />
      ) : (
        <SponsorLogo name={name} logoURL={logoURL} id={logoId} size={ROW_AVATAR} />
      )}
      <View style={{ flex: 1, gap: 4 }}>
        <Text variant="heading" numberOfLines={2} style={{ fontSize: 15, lineHeight: 20 }}>
          {name}
        </Text>
        {detail.map((line) => (
          <Text key={line} variant="subhead" tone="secondary" numberOfLines={2}>
            {line}
          </Text>
        ))}
        {shown.length || exhibitor ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            {exhibitor ? <ExhibitorTag /> : null}
            {shown.map((tag) => (
              <View
                key={tag}
                style={{
                  flexShrink: 1,
                  backgroundColor: colors.tagFill,
                  borderRadius: 6,
                  paddingHorizontal: 7,
                  paddingVertical: 2,
                }}>
                <Text variant="caption" tone="secondary" numberOfLines={1} style={{ fontWeight: '400' }}>
                  {tag}
                </Text>
              </View>
            ))}
            {extra > 0 ? (
              <Text variant="caption" tone="tertiary" numberOfLines={1} style={{ fontWeight: '400' }}>
                +{extra}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
    </>
  );

  const mainStyle = {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingLeft: 16,
    paddingVertical: 10,
  } as const;

  return (
    <View
      style={[
        {
          marginHorizontal: Layout.cardGutter,
          backgroundColor: pressed ? colors.surfacePressed : colors.surface,
        },
        groupEdge(colors.hairline, first, last),
      ]}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        {onPress ? (
          <Pressable
            onPress={onPress}
            onPressIn={() => setPressed(true)}
            onPressOut={() => setPressed(false)}
            accessibilityRole="button"
            accessibilityLabel={[name, ...detail, ...(exhibitor ? ['Exhibitor'] : []), ...tags].join(', ')}
            style={[mainStyle, onSayHi ? null : { paddingRight: 14 }]}>
            {main}
            {/* The chevron is inside the row's own target, so the whole width
                is one press (T509: it sat in a sibling View and a tap on the
                arrow did nothing). */}
            {onSayHi ? null : (
              <View {...DECORATIVE}>
                <Chevron />
              </View>
            )}
          </Pressable>
        ) : (
          <View style={[mainStyle, onSayHi ? null : { paddingRight: 14 }]}>{main}</View>
        )}
        {onSayHi ? (
          <View style={{ paddingLeft: 12, paddingRight: 14 }}>
            <Pressable
              onPress={onSayHi}
              accessibilityRole="button"
              accessibilityLabel={sayHiName ? `Say hi to ${sayHiName}` : 'Say hi'}
              hitSlop={{ top: slop, bottom: slop, left: 4, right: 4 }}
              style={({ pressed: down }) => ({
                minHeight: SAY_HI_HEIGHT,
                paddingHorizontal: 13,
                justifyContent: 'center',
                borderRadius: SAY_HI_HEIGHT / 2,
                backgroundColor: colors.accentSoft,
                opacity: down ? 0.7 : 1,
                ...webSlop({}, { top: slop, bottom: slop }),
              })}>
              <Text variant="subhead" tone="tint" numberOfLines={1} style={{ fontWeight: '600' }}>
                Say hi
              </Text>
            </Pressable>
          </View>
        ) : null}
      </View>
      {last ? null : (
        <View
          style={{ height: HAIRLINE, backgroundColor: colors.hairline, marginLeft: 16 + ROW_AVATAR + 12 }}
          {...DECORATIVE}
        />
      )}
    </View>
  );
}

/**
 * The attendee count or a sponsor tier above its card: 13pt semibold,
 * secondary, on the page background.
 */
function IndexHeader({ letter }: { letter: string }) {
  const colors = useTheme();
  return (
    <View
      style={{
        paddingHorizontal: Layout.titleGutter,
        paddingTop: 14,
        paddingBottom: 8,
        backgroundColor: colors.background,
      }}>
      <Text variant="subhead" tone="secondary" accessibilityRole="header" style={{ fontWeight: '600' }}>
        {letter}
      </Text>
    </View>
  );
}

/** The way into the sponsor showcase, at the top of the Sponsors segment. */
function ShowcaseBanner({ onPress }: { onPress: () => void }) {
  const colors = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Sponsor showcase"
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        marginHorizontal: Layout.cardGutter,
        marginTop: 12,
        paddingHorizontal: 16,
        paddingVertical: 14,
        minHeight: HIT_TARGET,
        borderRadius: Radius.lg,
        backgroundColor: colors.heroCard,
        opacity: pressed ? 0.85 : 1,
      })}>
      <Icon name="storefront" size={20} color={colors.onHero} />
      <View style={{ flex: 1 }}>
        <Text variant="heading" style={{ color: colors.onHero }}>
          Sponsor showcase
        </Text>
        <Text variant="subhead" style={{ color: colors.heroMuted }}>
          Every booth, and your passport
        </Text>
      </View>
      <Icon name="chevron.right" size={14} color={colors.heroMuted} />
    </Pressable>
  );
}
