import { useMemo, useState } from 'react';
import { Pressable, ScrollView, SectionList, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useRouter } from 'expo-router';
import { TIME_ZONE } from '@kgc/shared';
import { wallClock } from '@/components/home/home-core';
import { now } from '@/lib/clock';

import { isGated } from '@kgc/shared';

import { DECORATIVE } from '@/components/a11y';
import { DataError, DataErrorBanner } from '@/components/data-error';
import { EmptyState } from '@/components/empty-state';
import { Icon } from '@/components/icon';
import { groupEdge } from '@/components/list-row';
import { SegmentedControl } from '@/components/segmented-control';
import { TabHeader } from '@/components/tab-header';
import { TrackFilter } from '@/components/track-filter';
import { useCollapsingTitle } from '@/hooks/use-collapsing-title';
import { Text } from '@/components/text';
import { HAIRLINE, HIT_TARGET, Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useCommunityPosts } from '@/lib/data/community';
import { useSavedSessions } from '@/lib/data/saved-sessions';
import {
  countSessionsByTrack,
  filterSessions,
  formatClock,
  formatDayLong,
  formatDayTab,
  formatTime,
  isSearching,
  tracksLabel,
  useDays,
  useSessions,
  type Session,
} from '@/lib/data/sessions';
import { useTracks } from '@/lib/data/tracks';

/** Width of one day in the picker. */
const DAY_WIDTH = 56;
/** The round add button on a row. `hitSlop` takes it to HIT_TARGET. */
const ADD_SIZE = 36;
const DOT = 7;

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS_LONG = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/**
 * The agenda: the screen the app is judged on. Almost every attendee opens it
 * several times a day, often while walking between buildings.
 *
 * T458 layout: a large title with Full / Mine beside it, a search field, a
 * five-column day picker, a Tracks filter button, then the sessions under
 * time-slot labels, each slot one grouped card. A row is the title, "Room,
 * Speakers", the track as a 7pt dot and its name, and a round add button.
 *
 * Decisions kept from the earlier build:
 *
 * 1. **The track filter persists across days.** `trackIds` is screen state that
 *    choosing a day never touches, so an attendee can hold their tracks all
 *    week. The Tracks button shows which filter is on, and several tracks can
 *    be ticked at once in its sheet (`components/track-filter.tsx`).
 *
 * 2. **No engagement strip.** Nothing in this data model counts check-ins,
 *    likes or comments per session, so none are drawn.
 *
 * 3. **Search spans the whole programme, and says so.** A query drops the day
 *    filter (`filterSessions`), results regroup under day labels instead of
 *    time labels, and the day picker gives way to a line stating how many
 *    results across how many days, and which narrowing is still in force.
 */
/** The section list on Reanimated, so its scroll offset reaches the header on the UI thread. */
const AnimatedSectionList = Animated.createAnimatedComponent(SectionList<Session, { title: string }>);

export default function AgendaScreen() {
  const collapse = useCollapsingTitle();
  const colors = useTheme();
  const router = useRouter();
  const { sessions, error, loading, retry } = useSessions();
  const { tracks, error: tracksError } = useTracks();
  const days = useDays(sessions);
  const { saved, toggle, error: savedError, retry: retrySaved } = useSavedSessions();
  const { posts: meetups } = useCommunityPosts('meetup');

  const [day, setDay] = useState<string | null>(null);
  const [pickedTrackIds, setTrackIds] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [mine, setMine] = useState(false);

  // Open on today when the conference is on, by the venue's clock; otherwise
  // on the first day.
  const todayKey = wallClock(now(), TIME_ZONE).slice(0, 10);
  const activeDay = day ?? (days.includes(todayKey) ? todayKey : days[0]) ?? null;
  // A ticked track the organizers have since deleted would narrow the list
  // with nothing on screen naming it, so only listed tracks count.
  const trackIds = useMemo(
    () => pickedTrackIds.filter((id) => tracks.some((t) => t.id === id)),
    [pickedTrackIds, tracks],
  );
  const trackLabel = tracksLabel(
    tracks.filter((t) => trackIds.includes(t.id)).map((t) => t.name),
  );
  const searching = isSearching(search);

  const visible = useMemo(() => {
    if (!sessions) return [];
    const matched = filterSessions(sessions, { day: activeDay, trackIds, search });
    return mine ? matched.filter((s) => saved.has(s.id)) : matched;
  }, [sessions, activeDay, trackIds, search, mine, saved]);

  // Counted over the selected day (the whole agenda while searching), so the
  // number beside a track is what ticking it adds to this list. See
  // `countSessionsByTrack`.
  const trackCounts = useMemo(
    () => countSessionsByTrack(sessions ?? [], { day: activeDay, search }),
    [sessions, activeDay, search],
  );

  const matchedDays = useMemo(() => new Set(visible.map((s) => s.day)).size, [visible]);

  const sections = useMemo(
    () => (searching ? groupByDay(visible) : groupByStartTime(visible)),
    [visible, searching],
  );

  const header = (
    <TabHeader
      collapse={collapse}
      title="Agenda"
      trailing={
        <SegmentedControl
          options={['Full', 'Mine']}
          value={mine ? 1 : 0}
          onChange={(next) => setMine(next === 1)}
          stretch={false}
          label="Agenda view"
        />
      }
      search={{
        value: search,
        onChangeText: setSearch,
        placeholder: 'Sessions, rooms, speakers',
      }}>
      {searching ? (
        <SearchScope
          results={visible.length}
          days={matchedDays}
          trackName={trackLabel ?? undefined}
          mine={mine}
          onClear={() => setSearch('')}
        />
      ) : (
        <DayPicker days={days} active={activeDay} onSelect={setDay} />
      )}
      {tracksError ? <DataErrorBanner error={tracksError} subject="the track list" /> : null}
      {tracks.length ? (
        <TrackFilter
          tracks={tracks}
          selected={trackIds}
          counts={trackCounts}
          countScope={
            searching
              ? 'Sessions in your search'
              : activeDay
                ? `Sessions on ${formatDayLong(activeDay)}`
                : 'Sessions'
          }
          onChange={setTrackIds}
        />
      ) : null}
    </TabHeader>
  );

  if (error) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        {header}
        <DataError error={error} subject="the agenda" onRetry={retry} />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      {header}
      {savedError ? (
        <DataErrorBanner error={savedError} subject="your saved sessions" onRetry={retrySaved} />
      ) : null}
      {/*
        Automatic insets, explicitly: iOS only adjusts the first scroll view
        under the tab bar, and here that is the chip row (T456).
      */}
      <AnimatedSectionList
        {...collapse.scrollProps}
        sections={sections}
        keyExtractor={(s) => s.id}
        stickySectionHeadersEnabled
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ flexGrow: 1, paddingBottom: Spacing.xxl }}
        ListHeaderComponent={
          searching ? null : (
            <MeetupBanner count={meetups?.length ?? 0} onPress={() => router.push('/community')} />
          )
        }
        renderSectionHeader={({ section }) => <SlotLabel title={section.title} />}
        renderItem={({ item, index, section }) => (
          <AgendaRow
            session={item}
            saved={saved.has(item.id)}
            onToggleSaved={() => {
              // A session behind a ticket type or a seat cap is not a
              // one-tap add: its page explains the gate and holds the seat.
              if (isGated(item) && !saved.has(item.id)) {
                router.push({ pathname: '/agenda/[id]', params: { id: item.id } });
                return;
              }
              void toggle(item.id, item);
            }}
            first={index === 0}
            last={index === section.data.length - 1}
            onPress={() => router.push({ pathname: '/agenda/[id]', params: { id: item.id } })}
          />
        )}
        ListEmptyComponent={
          loading ? null : (
            <AgendaEmpty
              mine={mine}
              search={search}
              trackName={trackLabel ?? undefined}
              trackCount={trackIds.length}
              programmeDays={days.length}
            />
          )
        }
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      />
    </View>
  );
}

/**
 * Search results, grouped under their date.
 *
 * A cross-day result set under the usual time headers is unreadable — three
 * separate "9:00 AM" bands with no indication that they are three different
 * mornings — and worse than unreadable, it is misleading, because the reader's
 * only model of this screen is that everything on it is one day. The row's own
 * time column still carries the clock, so nothing is lost by spending the header
 * on the date instead.
 *
 * Sessions arrive sorted by `startsAtLocal`, whose first ten characters are the
 * day key, so one pass groups them and the days come out in order.
 */
function groupByDay(sessions: Session[]): { title: string; data: Session[] }[] {
  const out: { title: string; data: Session[] }[] = [];
  for (const session of sessions) {
    // Same reasoning as `groupByStartTime`: a session whose day key will not
    // parse has to land somewhere named rather than disappear.
    const title = formatDayTab(session.day) || 'Date to be confirmed';
    const current = out[out.length - 1];
    if (current && current.title === title) current.data.push(session);
    else out.push({ title, data: [session] });
  }
  return out;
}

/** Sessions arrive sorted by `startsAtLocal`, so one pass groups them. */
function groupByStartTime(sessions: Session[]): { title: string; data: Session[] }[] {
  const out: { title: string; data: Session[] }[] = [];
  for (const session of sessions) {
    // A session authored without a wall clock still has to appear somewhere
    // rather than vanish into a section with no name.
    const title = formatTime(session.startsAtLocal) || 'Time to be confirmed';
    const current = out[out.length - 1];
    if (current && current.title === title) current.data.push(session);
    else out.push({ title, data: [session] });
  }
  return out;
}

/** `2027-05-04` → the pieces the day strip draws, or `null` if malformed. */
function dayParts(day: string) {
  const [y, m, d] = (day ?? '').split('-').map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  // Built and read back in UTC so the label never shifts with the device's own
  // zone — the day key is already event-local. Same reason as `formatDayTab`.
  const date = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(date.getTime())) return null;
  const weekday = WEEKDAYS[date.getUTCDay()];
  const weekdayLong = WEEKDAYS_LONG[date.getUTCDay()];
  const month = MONTHS[m - 1];
  if (!weekday || !weekdayLong || !month) return null;
  return {
    weekday,
    number: String(d),
    year: String(y),
    spoken: `${weekdayLong} ${d} ${month} ${y}`,
  };
}


/**
 * The day picker: one 56pt column per day, weekday over date, the selected day
 * filled with the accent. Five days fit across an iPhone; more scroll.
 *
 * A `tablist`, so a screen reader announces "Monday 3 May 2027, tab, 1 of 5".
 */
function DayPicker({
  days,
  active,
  onSelect,
}: {
  days: string[];
  active: string | null;
  onSelect: (day: string) => void;
}) {
  const colors = useTheme();
  if (!days.length) return null;
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0 }}
      contentContainerStyle={{
        flexGrow: 1,
        justifyContent: 'space-between',
        paddingHorizontal: Layout.cardGutter,
        paddingTop: 14,
        gap: 4,
      }}>
      <View
        accessibilityRole="tablist"
        style={{ flexDirection: 'row', flexGrow: 1, justifyContent: 'space-between', gap: 4 }}>
        {days.map((d) => {
          const parts = dayParts(d);
          const selected = d === active;
          return (
            <Pressable
              key={d}
              onPress={() => onSelect(d)}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={parts?.spoken ?? d}
              style={({ pressed }) => ({
                alignItems: 'center',
                gap: 4,
                minWidth: DAY_WIDTH,
                minHeight: HIT_TARGET,
                paddingVertical: 8,
                borderRadius: Radius.button,
                backgroundColor: selected
                  ? colors.accent
                  : pressed
                    ? colors.surfacePressed
                    : 'transparent',
              })}>
              <Text
                variant="caption"
                style={{ color: selected ? colors.onAccentMuted : colors.textTertiary }}>
                {parts?.weekday ?? ''}
              </Text>
              <Text
                variant="title2"
                style={{ fontSize: 19, color: selected ? colors.onAccent : colors.text }}>
                {parts?.number ?? d}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}

/**
 * What a search actually covered, in the slot the day picker vacated: a count,
 * the days those results span, and every narrowing still in force. "Clear"
 * restores the picker on the day that was selected before.
 */
function SearchScope({
  results,
  days,
  trackName,
  mine,
  onClear,
}: {
  results: number;
  days: number;
  trackName?: string;
  mine: boolean;
  onClear: () => void;
}) {
  const colors = useTheme();
  const summary =
    results === 0
      ? 'No results'
      : `${results} ${results === 1 ? 'result' : 'results'} across ` +
        `${days} ${days === 1 ? 'day' : 'days'}`;
  // `trackName` is one track's name or "2 tracks"; both read after "in".
  const scope = [mine ? 'in your agenda' : null, trackName ? `in ${trackName}` : null]
    .filter(Boolean)
    .join(', ');

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: Spacing.sm,
        marginHorizontal: Layout.cardGutter,
        marginTop: 12,
        paddingLeft: Spacing.md,
        paddingRight: Spacing.xs,
        paddingVertical: Spacing.sm,
        minHeight: HIT_TARGET,
        borderRadius: Radius.lg,
        backgroundColor: colors.surface,
        borderWidth: HAIRLINE,
        borderColor: colors.hairline,
      }}>
      <View style={{ flex: 1 }}>
        <Text variant="subhead" accessibilityRole="header" style={{ fontWeight: '600' }}>
          {summary}
        </Text>
        <Text variant="caption" tone="secondary" style={{ fontWeight: '400' }}>
          Whole agenda searched{scope ? `, ${scope}` : ''}
        </Text>
      </View>
      <Pressable
        onPress={onClear}
        accessibilityRole="button"
        accessibilityLabel="Clear search"
        hitSlop={Spacing.sm}
        style={({ pressed }) => ({
          justifyContent: 'center',
          minHeight: HIT_TARGET,
          paddingHorizontal: Spacing.sm,
          opacity: pressed ? 0.5 : 1,
        })}>
        <Text variant="callout" tone="tint" style={{ fontWeight: '500' }}>
          Clear
        </Text>
      </Pressable>
    </View>
  );
}

/**
 * A pointer to the community's meet-ups, with a real count off the board. It
 * disappears when there is nothing to point at, because a banner that is
 * always present is a banner nobody reads.
 */
function MeetupBanner({ count, onPress }: { count: number; onPress: () => void }) {
  const colors = useTheme();
  if (count <= 0) return null;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`See ${count} ${count === 1 ? 'meet-up' : 'meet-ups'} in the community`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: Spacing.sm,
        marginHorizontal: Layout.cardGutter,
        marginTop: 14,
        paddingHorizontal: 14,
        paddingVertical: 12,
        minHeight: HIT_TARGET,
        borderRadius: Radius.lg,
        backgroundColor: colors.accentTint,
        opacity: pressed ? 0.8 : 1,
      })}>
      <Icon name="person.2" size={18} weight="regular" color={colors.tint} />
      <Text variant="callout" style={{ flex: 1, fontWeight: '600' }}>
        See {count} {count === 1 ? 'meet-up' : 'meet-ups'} in the community
      </Text>
      <Icon name="chevron.right" size={14} color={colors.chevron} />
    </Pressable>
  );
}

/**
 * The time-slot label above each group: 13pt semibold, secondary, on the page
 * background, sticky. A header for the rotor, so VoiceOver users can skip a
 * slot.
 */
function SlotLabel({ title }: { title: string }) {
  const colors = useTheme();
  return (
    <View
      style={{
        backgroundColor: colors.background,
        paddingHorizontal: Layout.titleGutter,
        paddingTop: 18,
        paddingBottom: 8,
      }}>
      <Text variant="subhead" tone="secondary" accessibilityRole="header" style={{ fontWeight: '600' }}>
        {title}
      </Text>
    </View>
  );
}

/**
 * One session in a slot's card: a live line when it is on now, the title,
 * "Room, Speakers", the track as a dot and its name, and the round add
 * button on the right (accent plus; a check on `accentSoft` once added).
 *
 * The body and the add button are **siblings, not nested**: a button inside a
 * button is invalid on web and ambiguous to a screen reader. The pressed fill
 * is lifted to the row they share.
 *
 * Nothing has a fixed height; every text box grows with Dynamic Type, and the
 * add button stays a fixed circle with its target made up by `hitSlop`.
 */
function AgendaRow({
  session,
  saved,
  onToggleSaved,
  onPress,
  first,
  last,
}: {
  session: Session;
  saved: boolean;
  onToggleSaved: () => void;
  onPress: () => void;
  first?: boolean;
  last?: boolean;
}) {
  const colors = useTheme();
  const [pressed, setPressed] = useState(false);
  const live = session.streamState === 'live';
  const meta = [session.roomName, session.speakerNames?.join(', ')].filter(Boolean).join(', ');
  const slop = (HIT_TARGET - ADD_SIZE) / 2;

  return (
    <View
      style={[
        {
          marginHorizontal: Layout.cardGutter,
          backgroundColor: pressed ? colors.surfacePressed : colors.surface,
        },
        groupEdge(colors.hairline, first, last),
      ]}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'flex-start',
          gap: 12,
          paddingHorizontal: 16,
          paddingVertical: 14,
        }}>
        <Pressable
          onPress={onPress}
          onPressIn={() => setPressed(true)}
          onPressOut={() => setPressed(false)}
          accessibilityRole="button"
          accessibilityLabel={
            `${session.title}, ${formatTime(session.startsAtLocal)} to ` +
            `${formatTime(session.endsAtLocal)}` +
            (session.roomName ? `, ${session.roomName}` : '') +
            (session.speakerNames?.length ? `, ${session.speakerNames.join(', ')}` : '') +
            (session.primaryTrackName ? `, ${session.primaryTrackName}` : '') +
            (live ? ', live now' : '') +
            (saved ? ', in your agenda' : '')
          }
          style={{ flex: 1, gap: 5 }}>
          {live ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View
                style={{ width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: colors.liveDot }}
                {...DECORATIVE}
              />
              <Text variant="label" style={{ color: colors.liveText }}>
                Live, ends {formatClock(session.endsAtLocal)}
              </Text>
            </View>
          ) : null}
          <Text variant="heading">{session.title}</Text>
          {meta ? (
            <Text variant="subhead" tone="secondary">
              {meta}
            </Text>
          ) : null}
          {session.primaryTrackName ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View
                style={{
                  width: DOT,
                  height: DOT,
                  borderRadius: DOT / 2,
                  backgroundColor: session.primaryTrackColor ?? colors.teal,
                }}
                {...DECORATIVE}
              />
              <Text variant="caption" tone="secondary">
                {session.primaryTrackName}
              </Text>
            </View>
          ) : null}
        </Pressable>
        <Pressable
          onPress={onToggleSaved}
          accessibilityRole="button"
          accessibilityState={{ selected: saved }}
          accessibilityLabel={saved ? `Remove ${session.title} from your agenda` : `Add ${session.title} to your agenda`}
          hitSlop={slop}
          style={({ pressed: down }) => ({
            width: ADD_SIZE,
            height: ADD_SIZE,
            borderRadius: ADD_SIZE / 2,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: HAIRLINE,
            borderColor: saved ? colors.accentSoft : colors.border,
            backgroundColor: saved ? colors.accentSoft : down ? colors.surfacePressed : colors.surface,
          })}>
          <Icon name={saved ? 'checkmark' : 'plus'} size={18} weight="semibold" color={colors.tint} />
        </Pressable>
      </View>
      {!last ? (
        <View style={{ height: HAIRLINE, backgroundColor: colors.hairline, marginLeft: 16 }} {...DECORATIVE} />
      ) : null}
    </View>
  );
}

/**
 * The four ways this list can be empty, kept apart.
 *
 * "No matches" over a five-day agenda that only ever searched Monday was the
 * defect this screen was carrying: an attendee reads it as "that speaker is not
 * at this conference" and stops looking. So the query is quoted back — nobody
 * trusts a search that will not repeat what it heard — and the scope is stated
 * outright, including the number of days and any track still narrowing it, which
 * is also the only thing that makes the next action obvious.
 *
 * Nothing here claims a scope the predicate does not have: it searches title,
 * location and speaker across every published day, which is what these strings
 * say and no more. Description and track name are *not* matched, so this stops
 * short of promising "anything about the session".
 *
 * Only the last of the four is "the organizers have entered nothing", and only
 * that one carries the app-wide phrase for it — "Not inputted yet", the same
 * words the organizer dashboard uses for an empty collection. A search with no
 * hit, a day with nothing in one track, and an agenda the attendee has not added
 * to are three different answers, and collapsing them into that phrase would
 * tell somebody the programme is unpublished when it is five days long.
 */
function AgendaEmpty({
  mine,
  search,
  trackName,
  trackCount,
  programmeDays,
}: {
  mine: boolean;
  search: string;
  /** One track's name, or "2 tracks" (`tracksLabel`). */
  trackName?: string;
  trackCount: number;
  programmeDays: number;
}) {
  const query = search.trim();

  // A query comes first, even inside Mine: it is the most recent thing the
  // attendee did, and "nothing saved yet" would be a lie about why the list is
  // empty when they have in fact just typed something with no match.
  if (query) {
    const where = mine
      ? 'your agenda'
      : `all ${programmeDays} ${programmeDays === 1 ? 'day' : 'days'}`;
    return (
      <EmptyState
        icon="magnifyingglass"
        title={`No sessions match “${query}”`}
        message={
          `Searched ${where}.` +
          (trackName ? ` Try clearing the track ${trackCount > 1 ? 'filters' : 'filter'}.` : '')
        }
      />
    );
  }

  if (mine) {
    return (
      <EmptyState
        icon="calendar.badge.plus"
        title="Nothing in your agenda yet"
        message="Tap + on a session to add it."
      />
    );
  }

  if (trackName) {
    return (
      <EmptyState
        icon="slider.horizontal.3"
        title={`Nothing in ${trackName} today`}
        message="Try another day."
      />
    );
  }

  return (
    <EmptyState
      icon="calendar"
      title="Not inputted yet"
    />
  );
}
