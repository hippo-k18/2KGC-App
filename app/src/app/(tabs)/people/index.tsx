import { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Platform, Pressable, ScrollView, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { groupSponsorsByTier, threadIdFor } from '@kgc/shared';

import { DECORATIVE, webSlop } from '@/components/a11y';
import { Avatar } from '@/components/avatar';
import { DataError } from '@/components/data-error';
import { EmptyState } from '@/components/empty-state';
import { FilterChip } from '@/components/filter-chip';
import { Chevron, Icon } from '@/components/icon';
import { SponsorLogo } from '@/components/sponsor-logo';
import { Text } from '@/components/text';
import { groupEdge } from '@/components/list-row';
import { MessagesButton } from '@/components/messages-button';
import { TabHeader } from '@/components/tab-header';
import { useCollapsingTitle } from '@/hooks/use-collapsing-title';
import { HAIRLINE, HIT_TARGET, Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  searchAttendees,
  useDirectory,
  useSavedContacts,
  useInterests,
  useSpeakers,
  useSponsors,
  type DirectoryEntry,
  type Speaker,
  type Sponsor,
} from '@/lib/data/directory';
import { useBlocked } from '@/lib/data/safety';
import { useExhibitors, type ExhibitorListing } from '@/lib/data/exhibitors';
import { useAuth } from '@/lib/auth/auth-provider';
import { useAppAccess } from '@/lib/data/app-access';

/**
 * Four now, where the segmented control's own note says "two or three".
 *
 * They still fit: each segment is `flex: 1` and its label wraps to two lines
 * rather than truncating, which is the case that note was written about. A
 * fifth would not, and the answer then is a separate screen rather than a
 * narrower label — an ellipsised segment is a control that no longer says what
 * it does.
 */
const SEGMENTS = ['Attendees', 'Speakers', 'Sponsors', 'Exhibitors'] as const;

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
  'Search sponsors',
  'Search exhibitors',
] as const;

const SEGMENT_FOR_PARAM: Record<string, number> = {
  attendees: 0,
  speakers: 1,
  sponsors: 2,
  exhibitors: 3,
};

/**
 * What an empty segment means, per segment.
 *
 * All four share one title — "Not inputted yet", the phrase the organizer
 * dashboard uses for a collection nobody has filled in, so the two surfaces
 * describe the same state in the same words. The *sentence* under it still
 * differs per segment, and that is the part that carries the meaning: one shared
 * line — "Attendees appear here as they join and opt in" — used to be shown
 * under all of them, so an empty exhibitor hall explained itself as an attendee
 * privacy setting. The exhibitor line is the one that has to be exact:
 * `exhibitorListings` is a projection of `exhibitors`, and nothing writes it on
 * the live project yet except the seed, so an empty list here genuinely means
 * "not projected", never "no exhibitors booked".
 */
const EMPTY = [
  'No attendees have opted into the directory yet.',
  'No speakers have been entered on the programme yet.',
  'No sponsors have been entered for this event yet.',
  'No exhibitor listings have been published yet.',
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
 * Drawn width of the A–Z rail.
 *
 * `Spacing.md`, which is also the row's right gutter — so the rail sits exactly
 * in the margin the rows already leave and never draws on top of their content.
 * It was 24, which put the strip 8pt over the "Say Hi" control as soon as the
 * rows stopped insetting themselves out of its way. iOS's own section index is
 * 15–20pt, so this is the platform's own figure rather than a value chosen to
 * make the arithmetic work.
 *
 * The *touch* target is unchanged at 44pt — `AlphabetRail` makes up the
 * difference with `hitSlop`, which is the whole point of drawing it small.
 */
const RAIL_WIDTH = Spacing.md;
/** Point size of a rail letter, held fixed — see `AlphabetRail`. */
const RAIL_LETTER = 11;
/** Minimum drawn height of one rail letter. The rail distributes the rest. */
const RAIL_LETTER_HEIGHT = 13;

/**
 * One item in the flattened directory list.
 *
 * A `SectionList` would express the A–Z sections more directly, but the index
 * rail has to turn a letter into a scroll position, and `scrollToLocation` on a
 * `SectionList` needs `getItemLayout` to be correct for *every* row — which it
 * cannot be, because these rows are text that grows with Dynamic Type. Flat
 * indices plus `scrollToIndex` with an `onScrollToIndexFailed` fallback works
 * whatever the rows actually measure.
 */
type Row =
  | { kind: 'index'; key: string; letter: string }
  | { kind: 'attendee'; key: string; person: DirectoryEntry }
  | { kind: 'speaker'; key: string; speaker: Speaker }
  | { kind: 'sponsor'; key: string; sponsor: Sponsor }
  | { kind: 'exhibitor'; key: string; exhibitor: ExhibitorListing };

/**
 * People — attendees, speakers, sponsors and exhibitors as segments of one tab.
 *
 * Whova scatters these across four places, three of which are behind a tile grid
 * most attendees never open. They are the same question — "who is here?" — so
 * they belong behind one control.
 *
 * The layout is Whova's Attendees screen: blue header with the search field in
 * it, a "Browse attendees by" chip row, a count heading, then rows of avatar,
 * name, affiliation and category tags with an A–Z rail down the right edge.
 *
 * ## What is deliberately not here
 *
 * **"Recommended", and its red badge.** That is a matching service, not a
 * filter — there is no interest-similarity score anywhere in this data model.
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
  const { messagingEnabled } = useAppAccess();
  /**
   * Which segment to open on, from `?segment=attendees|speakers|sponsors|exhibitors`.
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
  const [interest, setInterest] = useState<string | null>(null);
  const listRef = useRef<FlatList<Row>>(null);
  // Applied during render, React's pattern for state that follows a prop, so
  // the first frame already shows the right segment.
  const [appliedParam, setAppliedParam] = useState(segmentParam);
  if (segmentParam !== appliedParam) {
    setAppliedParam(segmentParam);
    const next = SEGMENT_FOR_PARAM[segmentParam ?? ''];
    if (next !== undefined) {
      setSegment(next);
      setInterest(null);
    }
  }
  useEffect(() => {
    if (segmentParam === undefined) return;
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
    router.setParams({ segment: undefined });
  }, [segmentParam, router]);

  const { people: allPeople, loading, error: peopleError, retry: retryPeople } = useDirectory();
  // People I blocked are left out of the list. Their profile still opens from a
  // link, which is where Unblock lives.
  const { blocked } = useBlocked();
  const people = useMemo(
    () => (allPeople ? allPeople.filter((p) => !blocked.has(p.uid)) : allPeople),
    [allPeople, blocked],
  );
  const { isSaved } = useSavedContacts();
  // Whova's "Bookmarked" chip. Real, because the bookmark itself is real.
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);
  const { speakers, error: speakersError, retry: retrySpeakers } = useSpeakers();
  const { sponsors, tiers, error: sponsorsError, retry: retrySponsors } = useSponsors();
  const { exhibitors, error: exhibitorsError, retry: retryExhibitors } = useExhibitors();

  // One segment is visible at a time, and each reads a different collection, so
  // the error belongs to the segment rather than to the screen. Showing the
  // directory's failure while Sponsors is selected would be reporting on a query
  // nobody is looking at.
  //
  // Indexed by segment rather than chained, because four segments is where the
  // nested ternaries stopped being readable and started being the place a fifth
  // one would be wired up wrong.
  const sources = [
    { error: peopleError, retry: retryPeople, subject: 'the attendee list' },
    { error: speakersError, retry: retrySpeakers, subject: 'the speaker list' },
    { error: sponsorsError, retry: retrySponsors, subject: 'the sponsor list' },
    { error: exhibitorsError, retry: retryExhibitors, subject: 'the exhibitor list' },
  ];
  const { error: segmentError, retry: retrySegment, subject: segmentSubject } = sources[segment];
  const interests = useInterests(people);

  const visiblePeople = useMemo(() => {
    if (!people) return [];
    const found = searchAttendees(people, search, interest);
    // Applied after the search seam rather than inside it: bookmarks are a
    // per-user overlay on the directory, not a property of it, and
    // `searchAttendees` has to stay the one swappable implementation.
    return bookmarkedOnly ? found.filter((p) => isSaved(p.uid)) : found;
  }, [people, search, interest, bookmarkedOnly, isSaved]);

  const visibleSpeakers = useMemo(() => {
    const n = search.trim().toLowerCase();
    return (speakers ?? []).filter(
      (s) => !n || s.name.toLowerCase().includes(n) || (s.company ?? '').toLowerCase().includes(n),
    );
  }, [speakers, search]);

  const visibleSponsors = useMemo(() => {
    const n = search.trim().toLowerCase();
    return (sponsors ?? []).filter((s) => !n || s.name.toLowerCase().includes(n));
  }, [sponsors, search]);

  // Booth number is searchable as well as the name: somebody holding a printed
  // floor plan is looking up "E04", not a company they have not heard of.
  const visibleExhibitors = useMemo(() => {
    const n = search.trim().toLowerCase();
    return (exhibitors ?? []).filter(
      (e) =>
        !n ||
        e.name.toLowerCase().includes(n) ||
        (e.boothNumber ?? '').toLowerCase().includes(n),
    );
  }, [exhibitors, search]);

  /**
   * The flat list, plus where each letter's section starts.
   *
   * Only the attendee segment is sectioned. Speakers are few enough to scroll,
   * sponsors are ordered by tier — a commercial commitment that an alphabetical
   * rail would quietly reorder — and exhibitors are ordered by booth number,
   * which is the order somebody walking the hall is already in.
   */
  const { rows, letterIndex } = useMemo(() => {
    if (segment === 1) {
      return {
        rows: visibleSpeakers.map<Row>((s) => ({ kind: 'speaker', key: s.id, speaker: s })),
        letterIndex: new Map<string, number>(),
      };
    }
    if (segment === 2) {
      // One band per tier, in the order and under the names the organizer set on
      // the dashboard. The band is the attendee list's letter band, reused.
      const out: Row[] = [];
      for (const g of groupSponsorsByTier(tiers, visibleSponsors)) {
        out.push({ kind: 'index', key: `tier-${g.tier.id}`, letter: g.tier.name });
        for (const s of g.sponsors) out.push({ kind: 'sponsor', key: s.id, sponsor: s });
      }
      return { rows: out, letterIndex: new Map<string, number>() };
    }
    if (segment === 3) {
      return {
        rows: visibleExhibitors.map<Row>((e) => ({ kind: 'exhibitor', key: e.id, exhibitor: e })),
        letterIndex: new Map<string, number>(),
      };
    }

    const out: Row[] = [];
    const index = new Map<string, number>();
    let current = '';
    for (const person of visiblePeople) {
      const letter = initialLetter(person.name);
      if (letter !== current) {
        current = letter;
        index.set(letter, out.length);
        out.push({ kind: 'index', key: `index-${letter}`, letter });
      }
      out.push({ kind: 'attendee', key: person.id, person });
    }
    return { rows: out, letterIndex: index };
  }, [segment, visiblePeople, visibleSpeakers, visibleSponsors, visibleExhibitors, tiers]);

  const count = rows.filter((r) => r.kind !== 'index').length;

  const noun = SEGMENTS[segment].toLowerCase();
  const heading = `${count} ${count === 1 ? noun.replace(/s$/, '') : noun}${interest ? ` in ${interest}` : ''}`;

  const railVisible = segment === 0 && letterIndex.size > 1;

  const jumpTo = (letter: string) => {
    const index = letterIndex.get(letter);
    if (index === undefined) return;
    listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0 });
  };

  /**
   * Changing what the list *is* has to return it to the top. Without this,
   * switching from a scrolled-to-the-Zs attendee list to Speakers keeps the
   * offset and opens on the last four names, which reads as a broken screen.
   */
  const toTop = () => listRef.current?.scrollToOffset({ offset: 0, animated: false });

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <TabHeader
        collapse={collapse}
        title="People"
        trailing={messagingEnabled ? <MessagesButton from="people" /> : null}
        segments={{
          options: SEGMENTS,
          value: segment,
          label: 'Directory',
          onChange: (next) => {
            setSegment(next);
            setInterest(null);
            toTop();
          },
        }}
        search={{
          value: search,
          onChangeText: (next) => {
            setSearch(next);
            toTop();
          },
          placeholder: PLACEHOLDERS[segment],
        }}>
        {segment === 0 && interests.length ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            accessibilityLabel="Browse attendees by"
            style={{ flexGrow: 0 }}
            contentContainerStyle={{
              paddingHorizontal: Layout.cardGutter,
              paddingTop: 12,
              gap: Spacing.sm,
            }}>
            <FilterChip
              label="Everyone"
              role="tab"
              selected={interest === null && !bookmarkedOnly}
              onPress={() => {
                setInterest(null);
                setBookmarkedOnly(false);
                toTop();
              }}
            />
            <FilterChip
              label="Bookmarked"
              role="tab"
              selected={bookmarkedOnly}
              onPress={() => {
                setBookmarkedOnly((on) => !on);
                setInterest(null);
                toTop();
              }}
            />
            {interests.map((i) => (
              <FilterChip
                key={i}
                label={i}
                role="tab"
                selected={interest === i}
                onPress={() => {
                  setInterest(interest === i ? null : i);
                  toTop();
                }}
              />
            ))}
          </ScrollView>
        ) : null}
      </TabHeader>

      <View style={{ flex: 1 }}>
        <Animated.FlatList
          {...collapse.scrollProps}
          ref={listRef}
          data={rows}
          // The tab bar floats over the screen on iOS 26+, and iOS only insets
          // the first scroll view it finds, which here is not this one.
          contentInsetAdjustmentBehavior="automatic"
          keyExtractor={(row) => row.key}
          // `flexGrow`, so searching for nonsense centres "No matches" in the
          // list rather than leaving 286pt of void under it.
          contentContainerStyle={{ flexGrow: 1, paddingBottom: Spacing.xxl }}
          // Without `getItemLayout` — which text that grows with Dynamic Type
          // makes impossible to state honestly — a jump past the render window
          // fails. Land on the estimate, then take the exact index once the rows
          // there have mounted.
          onScrollToIndexFailed={(info) => {
            listRef.current?.scrollToOffset({
              offset: info.averageItemLength * info.index,
              animated: false,
            });
            setTimeout(
              () => listRef.current?.scrollToIndex({ index: info.index, animated: false }),
              60,
            );
          }}
          renderItem={({ item, index }) => {
            if (item.kind === 'index') return <IndexHeader letter={item.letter} />;

            // First and last of its band: each letter or tier is one card.
            const first = index === 0 || rows[index - 1]?.kind === 'index';
            const last = index === rows.length - 1 || rows[index + 1]?.kind === 'index';

            if (item.kind === 'speaker') {
              const s = item.speaker;
              return (
                <DirectoryRow
                  name={s.name}
                  photoURL={s.photoURL}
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

            if (item.kind === 'exhibitor') {
              const e = item.exhibitor;
              return (
                <DirectoryRow
                  name={e.name}
                  logoURL={e.logoURL}
                  // The booth number is the line somebody in the hall is
                  // reading; the description is what tells them whether to walk
                  // over. Neither is a tag, because tags on this row are a set
                  // and these are one value each.
                  lines={[
                    e.boothNumber ? `Booth ${e.boothNumber}` : undefined,
                    e.description,
                  ]}
                  tags={[]}
                  onPress={() =>
                    router.push({ pathname: '/people/exhibitor/[id]', params: { id: e.id } })
                  }
                  first={first}
                  last={last}
                />
              );
            }

            if (item.kind === 'sponsor') {
              const s = item.sponsor;
              return (
                <DirectoryRow
                  name={s.name}
                  logoURL={s.logoURL}
                  // No tier here: the band above the row is the tier, under the
                  // organizer's own name for it, and printing it again put
                  // "Platinum" three times in the first six centimetres.
                  lines={[s.boothLocation ? `Booth ${s.boothLocation}` : undefined]}
                  tags={s.offers?.slice(0, 2) ?? []}
                  onPress={() =>
                    router.push({ pathname: '/people/sponsor/[id]', params: { id: s.id } })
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
                lines={[[p.title, p.company].filter(Boolean).join(', ')]}
                tags={p.interests ?? []}
                onPress={() => router.push({ pathname: '/people/[uid]', params: { uid: p.uid } })}
                onSayHi={
                  user && !isMe && messagingEnabled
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
                          params: { threadId: threadIdFor(user.uid, p.uid), to: p.uid },
                        })
                    : undefined
                }
                sayHiName={p.name}
                first={first}
                last={last}
              />
            );
          }}
          ListEmptyComponent={
            // The error branch comes first, and it is the reason this component
            // exists in its current shape: "Nobody here yet — attendees appear
            // here as they join and opt in" is what a `permission-denied` on the
            // directory used to render, which is a confident, false, reassuring
            // account of a thousand-person conference.
            segmentError ? (
              <DataError
                error={segmentError}
                subject={segmentSubject}
                onRetry={retrySegment}
              />
            ) : loading ? null : (
              <EmptyState
                icon={segment === 3 ? 'storefront' : 'person.2'}
                // A query the attendee typed is not an empty collection, so it
                // keeps its own answer — see `data-error.tsx` for the third
                // state these three must never be folded into.
                title={search || interest ? 'No matches' : 'Not inputted yet'}
                message={
                  search || interest
                    ? 'Try a different name, company or category.'
                    : EMPTY[segment]
                }
              />
            )
          }
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        />

        {railVisible ? <AlphabetRail letters={[...letterIndex.keys()]} onJump={jumpTo} /> : null}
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
  logoURL,
  lines,
  tags,
  onPress,
  onSayHi,
  sayHiName,
  first,
  last,
}: {
  name: string;
  photoURL?: string;
  logoURL?: string;
  lines: (string | undefined)[];
  tags: string[];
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
      {logoURL === undefined ? (
        <Avatar name={name} photoURL={photoURL} size={ROW_AVATAR} />
      ) : (
        <SponsorLogo name={name} logoURL={logoURL} size={ROW_AVATAR} />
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
        {shown.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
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
    paddingVertical: 12,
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
            accessibilityLabel={[name, ...detail, ...tags].join(', ')}
            style={mainStyle}>
            {main}
          </Pressable>
        ) : (
          <View style={mainStyle}>{main}</View>
        )}
        <View style={{ paddingLeft: 12, paddingRight: 14 }}>
          {onSayHi ? (
            <Pressable
              onPress={onSayHi}
              accessibilityRole="button"
              accessibilityLabel={sayHiName ? `Say hi to ${sayHiName}` : 'Say hi'}
              accessibilityHint="Opens a message thread"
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
          ) : onPress ? (
            <View {...DECORATIVE}>
              <Chevron />
            </View>
          ) : null}
        </View>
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
 * A letter (attendees) or tier (sponsors) above its card: 13pt semibold,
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

/**
 * The A–Z index down the right edge.
 *
 * ## It is a real control, not decoration
 *
 * The obvious way to build this is a column of tiny `Text`s, which is what makes
 * every implementation of it unusable with a screen reader: 26 unlabelled
 * single characters between the search field and the list. Each letter here is a
 * button labelled "Jump to A", the rail itself is a `tablist`-free plain group
 * with its own label, and the letters are only those the visible list actually
 * contains — jumping to a letter nobody's surname starts with is a dead control,
 * and a dead control is worse than a missing one.
 *
 * ## Targets
 *
 * A letter is drawn at 13pt tall, because 26 of them at 44 would be 1,144pt on a
 * 852pt screen. The rail stretches to the list's full height and distributes the
 * letters through it, so with the ~15 letters a real directory produces each one
 * gets 40–50pt of vertical space; `hitSlop` extends every letter 20pt to the
 * left, which puts the horizontal target at exactly 44 even though the drawn
 * strip is 24 wide. It used to add another `RAIL_WIDTH` on the right as well,
 * which reached past the screen edge and did nothing except make the target 68
 * wide — 24pt of it lying over the rows' own "Say Hi" control, now that the rows
 * no longer inset themselves out of the rail's way. Vertical slop is zero:
 * adjacent letters share an edge, and overlapping targets in a list of 26 would
 * mean the letter you land on is not the letter you pressed.
 *
 * ## The one place text does not scale
 *
 * `allowFontScaling={false}`, for the same reason `Avatar` does it: the rail is
 * a fixed-height column that cannot grow, and at the largest accessibility sizes
 * 26 letters at 25pt would be twice the height of the phone. Nothing is lost —
 * the rail is an accelerator for a list that is fully navigable without it, and
 * the list's own text scales normally.
 */
function AlphabetRail({ letters, onJump }: { letters: string[]; onJump: (letter: string) => void }) {
  const colors = useTheme();

  return (
    <View
      pointerEvents="box-none"
      accessible={false}
      accessibilityLabel="Alphabet index"
      style={{
        position: 'absolute',
        top: Spacing.sm,
        bottom: Spacing.sm,
        right: 0,
        width: RAIL_WIDTH,
        alignItems: 'center',
      }}>
      {letters.map((letter) => (
        <Pressable
          key={letter}
          onPress={() => onJump(letter)}
          accessibilityRole="button"
          accessibilityLabel={`Jump to ${letter === '#' ? 'other' : letter}`}
          hitSlop={{ left: HIT_TARGET - RAIL_WIDTH }}
          style={({ pressed }) => ({
            // `border-box` on web, so the width has to grow with `webSlop`'s padding.
            width: Platform.OS === 'web' ? HIT_TARGET : RAIL_WIDTH,
            ...webSlop({}, { left: HIT_TARGET - RAIL_WIDTH }),
            /*
             * The letters share edges rather than being spread with
             * `space-evenly`, which is what the paragraph above always claimed
             * and what the rail never did: with 20 letters over 430pt each got
             * 21pt of space and 13pt of target, and the 8pt between them
             * pressed nothing at all. `flex: 1` hands each letter its share of
             * the rail, so the target is the strip.
             */
            flex: 1,
            minHeight: RAIL_LETTER_HEIGHT,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.4 : 1,
          })}>
          <Text
            allowFontScaling={false}
            style={{ fontSize: RAIL_LETTER, lineHeight: RAIL_LETTER + 2, fontWeight: '600', color: colors.tint }}>
            {letter}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

/** First letter of a name, with everything non-alphabetic collected under "#". */
function initialLetter(name: string): string {
  const first = name.trim()[0]?.toUpperCase() ?? '#';
  return first >= 'A' && first <= 'Z' ? first : '#';
}
