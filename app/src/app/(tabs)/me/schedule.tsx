import { useMemo, useState } from 'react';
import { SectionList, View } from 'react-native';

import { TIME_ZONE } from '@kgc/shared';
import { useRouter } from 'expo-router';

import { DataError } from '@/components/data-error';
import { EmptyState } from '@/components/empty-state';
import { DropdownFilter } from '@/components/dropdown-filter';
import { pickDay, wallClock } from '@/components/home/home-core';
import { MyDayTimeline } from '@/components/home/my-day';
import { groupEdge, ListRow, SectionHeader } from '@/components/list-row';
import { PushedHeader } from '@/components/pushed-header';
import { SegmentedControl } from '@/components/segmented-control';
import { SessionCard } from '@/components/session-card';
import { Text } from '@/components/text';
import { HAIRLINE, Layout, Spacing } from '@/constants/theme';
import { usePullToRefresh } from '@/hooks/use-pull-to-refresh';
import { useTheme } from '@/hooks/use-theme';
import { useNow } from '@/lib/clock';
import { placementWhen, useMyGatherings } from '@/lib/data/gatherings';
import { useSavedSessions } from '@/lib/data/saved-sessions';
import { useSessionSeat } from '@/lib/data/session-seats';
import { formatDayTab, useSessions, type Session } from '@/lib/data/sessions';

/**
 * One saved session, with the notes that hang off it: where the attendee
 * stands on a capped session (seated, or still waiting) and a clash warning.
 * A component of its own so each row holds its own seat listener, and a
 * session with no cap holds none. Only a handful of saved sessions are ever
 * capped.
 *
 * The notes are a sub-row of the same grouped card, so the session's own
 * bottom edge moves down to them when there are any.
 */
function ScheduleItem({
  session,
  saved,
  clash,
  first,
  last,
  onPress,
}: {
  session: Session;
  saved: boolean;
  clash: boolean;
  first: boolean;
  last: boolean;
  onPress: () => void;
}) {
  const colors = useTheme();
  const seat = useSessionSeat(session);
  const seatLine =
    seat.gated && seat.ready
      ? (seat.ticketLine ?? seat.mySeatLine ?? 'No seat reserved.')
      : null;
  const hasNotes = Boolean(seatLine) || clash;
  return (
    <View>
      <SessionCard
        session={session}
        saved={saved}
        first={first}
        last={last && !hasNotes}
        onPress={onPress}
      />
      {hasNotes ? (
        <View style={[{ backgroundColor: colors.surface }, groupEdge(colors.hairline, false, last)]}>
          <View style={{ paddingHorizontal: Spacing.md, paddingVertical: 10, gap: 4 }}>
            {seatLine ? (
              <Text variant="caption" tone={seat.mine === 'seated' ? 'secondary' : 'danger'}>
                {seatLine}
              </Text>
            ) : null}
            {clash ? (
              <Text variant="caption" tone="danger">
                Overlaps another session you saved
              </Text>
            ) : null}
          </View>
          {!last ? (
            <View
              style={{ height: HAIRLINE, backgroundColor: colors.hairline, marginLeft: Spacing.md }}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** More saved days than this and the day picker becomes a dropdown. */
const MAX_DAY_SEGMENTS = 4;

/**
 * My Schedule — the saved sessions, grouped by day and flagged for clashes.
 *
 * The clash warning is the part that earns its place. At eleven tracks people
 * routinely save two things in the same slot and only discover it when they are
 * standing in the wrong room; Whova shows the conflict but does not surface it
 * until you open the session.
 *
 * Above the list, one day as a timeline (`MyDayTimeline`, shared with Home):
 * the free time between sessions and a marker where the clock is.
 */
export default function MyScheduleScreen() {
  const colors = useTheme();
  const router = useRouter();
  const { sessions, error: sessionsError, retry: retrySessions } = useSessions();
  const { saved, ready: savedReady, isSaved, error: savedError, retry: retrySaved } = useSavedSessions();
  /**
   * Round tables and meeting slots an organizer placed this attendee at.
   *
   * Here rather than on a screen of its own because a table at 13:00 is a place
   * you have to be at 13:00, which is what this screen is: the saved sessions
   * are only the half of the day an attendee chose for themselves.
   *
   * ⚠️ **Nothing writes these yet** — `useMyGatherings`'s header has the reason
   * in full, and it is a modelling gap rather than an unfinished job: the plan
   * stores typed names, not uids, so there is no key to project on. The section
   * therefore renders nothing at all rather than an empty card promising a
   * feature: a heading over "no tables yet" is a claim that somebody will one
   * day put one there, and until the plan carries a uid nobody can.
   */
  const { placements } = useMyGatherings();

  // This screen is the intersection of two listeners, and either one failing
  // empties it. "Nothing saved yet — add sessions from the agenda" was therefore
  // shown to attendees whose whole week was already in here.
  const error = savedError ?? sessionsError;
  const retry = savedError ? retrySaved : retrySessions;
  const subject = savedError ? 'your saved sessions' : 'the agenda';
  const { refreshControl } = usePullToRefresh([retrySessions, retrySaved]);

  const { sections, clashes } = useMemo(() => {
    const mine = (sessions ?? []).filter((s) => saved.has(s.id));
    const byDay = new Map<string, typeof mine>();
    for (const s of mine) byDay.set(s.day, [...(byDay.get(s.day) ?? []), s]);

    // Two sessions clash if their local intervals overlap. Comparing wall-clock
    // strings is safe here because everything is in the event's own zone.
    const clash = new Set<string>();
    for (const day of byDay.values()) {
      for (let i = 0; i < day.length; i++) {
        for (let j = i + 1; j < day.length; j++) {
          if (day[i].startsAtLocal < day[j].endsAtLocal && day[j].startsAtLocal < day[i].endsAtLocal) {
            clash.add(day[i].id);
            clash.add(day[j].id);
          }
        }
      }
    }

    return {
      sections: [...byDay.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([day, data]) => ({ title: day, data })),
      clashes: clash,
    };
  }, [sessions, saved]);

  // The timeline at the top shows one day: the one picked above it, or
  // today, or the next day with something saved.
  const stamp = wallClock(useNow(), TIME_ZONE);
  const savedDays = sections.map((sec) => sec.title);
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const timelineDay =
    pickedDay && savedDays.includes(pickedDay)
      ? pickedDay
      : (pickDay(savedDays, stamp) ?? savedDays[0] ?? null);
  const timelineSessions = sections.find((sec) => sec.title === timelineDay)?.data ?? [];
  const openSession = (id: string) => router.push({ pathname: '/agenda/[id]', params: { id } });

  return (
    <>
      <PushedHeader title="My schedule" backTitle="Me" backHref="/me" />
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <SectionList
          // The tab bar floats over the screen on iOS 26+; without this the last
          // session sat under it.
          contentInsetAdjustmentBehavior="automatic"
          sections={sections}
          refreshControl={refreshControl}
          keyExtractor={(s) => s.id}
          contentContainerStyle={{
            flexGrow: 1,
            paddingHorizontal: Layout.cardGutter,
            paddingTop: Spacing.sm,
            paddingBottom: Spacing.xxl,
          }}
          ListHeaderComponent={
            <View>
              <Text
                variant="title"
                accessibilityRole="header"
                style={{ paddingHorizontal: Layout.titleGutter - Layout.cardGutter }}>
                My schedule
              </Text>
              {timelineDay && timelineSessions.length ? (
                <View style={{ gap: 10, paddingTop: 12, paddingBottom: Spacing.sm }}>
                  {savedDays.length > 1 ? (
                    // Which day the timeline shows. A segmented control for
                    // the usual three or four conference days, every one in
                    // view; a dropdown past that, where segments would be too
                    // narrow to read. Was a sideways chip row (T491).
                    savedDays.length <= MAX_DAY_SEGMENTS ? (
                      <SegmentedControl
                        options={savedDays.map(formatDayTab)}
                        value={Math.max(0, savedDays.indexOf(timelineDay))}
                        label="Day shown on the timeline"
                        onChange={(i) => setPickedDay(savedDays[i])}
                      />
                    ) : (
                      <View style={{ flexDirection: 'row' }}>
                        <DropdownFilter
                          mode="single"
                          icon="calendar"
                          options={savedDays.map((d) => ({ id: d, label: formatDayTab(d) }))}
                          selected={[timelineDay]}
                          onChange={(next) => setPickedDay(next[0] ?? null)}
                          allLabel="Day"
                          noun="Day"
                          accessibilityNoun="Day shown on the timeline"
                        />
                      </View>
                    )
                  ) : null}
                  <MyDayTimeline sessions={timelineSessions} stamp={stamp} onOpen={openSession} />
                </View>
              ) : null}
              {placements.length ? (
                <View>
                  <SectionHeader
              // Sticky, so it needs the page behind it: without a fill it
              // drew over the row scrolling under it (T465, iPhone SE).
              style={{
                paddingHorizontal: Layout.titleGutter - Layout.cardGutter,
                backgroundColor: colors.background,
              }}>
                    Tables and meetings
                  </SectionHeader>
                  {placements.map((p, i) => (
                    <ListRow
                      key={p.id}
                      title={p.title}
                      // The organizer's own words for where and when. Blank when
                      // they set neither, which is a real state for a table that
                      // has been agreed before the room grid was.
                      subtitle={placementWhen(p) || undefined}
                      // A cancelled table is mirrored rather than dropped: "your
                      // seat is cancelled" is the one status an attendee most
                      // needs, and deleting the row would say only that it had
                      // stopped existing.
                      meta={p.status === 'cancelled' ? 'Cancelled' : p.host || undefined}
                      first={i === 0}
                      last={i === placements.length - 1}
                    />
                  ))}
                </View>
              ) : null}
            </View>
          }
          renderSectionHeader={({ section }) => (
            <SectionHeader
              // Sticky, so it needs the page behind it: without a fill it
              // drew over the row scrolling under it (T465, iPhone SE).
              style={{
                paddingHorizontal: Layout.titleGutter - Layout.cardGutter,
                backgroundColor: colors.background,
              }}>
              {formatDayTab(section.title)}
            </SectionHeader>
          )}
          renderItem={({ item, index, section }) => (
            <ScheduleItem
              session={item}
              saved={isSaved(item.id)}
              clash={clashes.has(item.id)}
              first={index === 0}
              last={index === section.data.length - 1}
              onPress={() => router.push({ pathname: '/agenda/[id]', params: { id: item.id } })}
            />
          )}
          ListEmptyComponent={
            error ? (
              <DataError error={error} subject={subject} onRetry={retry} />
            ) : !savedReady || sessions == null ? null : (
              <EmptyState
                icon="star"
                title="Nothing saved yet"
                message="Add sessions from the agenda."
              />
            )
          }
        />
      </View>
    </>
  );
}
