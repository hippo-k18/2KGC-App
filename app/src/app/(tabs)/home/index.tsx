import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Image, Pressable, useWindowDimensions, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useRouter, type Href } from 'expo-router';

import { EVENT, TIME_ZONE } from '@kgc/shared';

import { DECORATIVE, webSlop } from '@/components/a11y';
import { combineFailures, DataErrorBanner } from '@/components/data-error';
import { Chevron, Icon, type IconName } from '@/components/icon';
import {
  alsoLive,
  canWatchLive,
  heroCountdown,
  orderNow,
  pickDay,
  preEventLine,
  scheduleSummary,
  wallClock,
} from '@/components/home/home-core';
import { Enter, PreEventStrip, RefreshedNote } from '@/components/home/home-motion';
import { MyDayTimeline } from '@/components/home/my-day';
import { ScheduleStrip } from '@/components/home/schedule-strip';
import { ListRow } from '@/components/list-row';
import { MessagesButton } from '@/components/messages-button';
import { SectionCard } from '@/components/section-card';
import { SessionCard } from '@/components/session-card';
import { SuggestedCarousel } from '@/components/suggested-people';
import { ProfileButton, TabHeader } from '@/components/tab-header';
import { useVenueMapAvailable } from '@/lib/data/app-content';
import { useHotels } from '@/lib/data/hotels';
import { VenueMapCard } from '@/components/venue/home-map-card';
import { TicketLinkOffer } from '@/components/ticket-link-offer';
import { useCollapsingTitle } from '@/hooks/use-collapsing-title';
import { usePullToRefresh } from '@/hooks/use-pull-to-refresh';
import { Text } from '@/components/text';
import { useEventSettings } from '@/lib/data/event-settings';
import { useGamification, useMyScore } from '@/lib/data/engagement';
import { HAIRLINE, HIT_TARGET, Layout, Radius, Spacing } from '@/constants/theme';
import { useScheme, useTheme } from '@/hooks/use-theme';
import { perfMark } from '@/lib/perf/marks';
import { useAuth } from '@/lib/auth/auth-provider';
import { useNow } from '@/lib/clock';
import { SponsorBanner } from '@/components/sponsor-banner';
import { useAnnouncements, useNowNext } from '@/lib/data/announcements';
import { useAppAccess } from '@/lib/data/app-access';
import { totalUnread, useThreads } from '@/lib/data/messages';
import { useBlocked } from '@/lib/data/safety';
import { unreadNotices, useNotifications } from '@/lib/data/notifications';
import { useSavedSessions } from '@/lib/data/saved-sessions';
import {
  formatDayTab,
  formatTimeRange,
  useDays,
  useSessions,
  type Session,
} from '@/lib/data/sessions';
import { useSuggestions } from '@/lib/data/suggestions';

/** Drawn height of an organizer's banner image, when one is saved. */
const BANNER_HEIGHT = 150;
/** Explore grid: four across. */
const GRID_COLUMNS = 4;
/** Side of an Explore tile's glyph square. */
const TILE = 56;
/** Lines of the description shown before "See more". */
const DESCRIPTION_COLLAPSED_LINES = 4;
/** Drawn height of the "See more" link; `hitSlop` takes it to 44. */
const LINK_HEIGHT = 28;
const LINK_SLOP = {
  top: (HIT_TARGET - LINK_HEIGHT) / 2,
  bottom: (HIT_TARGET - LINK_HEIGHT) / 2,
  left: Spacing.sm,
  right: Spacing.sm,
};
/** Hero pill buttons. */
const PILL_HEIGHT = 36;
/** Items on the open schedule strip's "My day". The full day is on My schedule. */
const MY_DAY_ITEMS = 4;
/** Upcoming sessions listed when the schedule strip is open. */
const STRIP_SESSIONS = 4;
/** People in the Home carousel. */
const CAROUSEL_PEOPLE = 10;

/**
 * The event blurb.
 *
 * A module constant rather than a field on `EVENT`, because `EVENT` lives in
 * `@kgc/shared` and is imported by Cloud Functions and the importer; marketing
 * copy has no business travelling there. When an event document is added, this
 * becomes `event.description` and this constant goes away.
 */
const EVENT_DESCRIPTION =
  'Knowledge Graphs for AI in the Enterprise.\n\n' +
  'Five days of workshops and talks from the people building enterprise ' +
  'knowledge graphs and the teams running them in production.';

const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * Home, in the T491 layout.
 *
 * A large "Today" title with the date above it and two round buttons
 * (Messages with its unread badge, your avatar). Then the navy "Happening now" hero with the
 * KGC graph mesh in its corner, a countdown that ticks every 30 seconds and a
 * "Watch live" pill only while a streamed session is on or about to start.
 * Before the event a strip above it counts the days.
 *
 * Then the Explore grid, high up where the owner wants it (the first seven
 * resources and More, which opens the rest in place), the small venue map
 * card, and ONE compact schedule row ("Next 11:00 ...", "2 more today") that
 * opens in place to what else is on, the next sessions, My day and the
 * schedule changes, which are a badge on that row rather than a card of their
 * own. Then "People you might want to meet", organizer announcements, and the
 * event description at the foot.
 *
 * Sections fade up in a short stagger on first mount, and not at all under
 * Reduce Motion. Pull to refresh re-opens every listener on the screen.
 *
 * Before the programme starts `useNowNext` falls back to the opening sessions,
 * and the labels say so ("Opens with", "Then") rather than claiming something
 * is live.
 *
 * Photos and Leaderboard are not drawn at all: neither has a screen this app
 * could open, and a tile whose only job is to say what the app cannot do is
 * the product narrating its own incompleteness to someone who can do nothing
 * about it.
 */
export default function HomeScreen() {
  const venueMap = useVenueMapAvailable();
  const collapse = useCollapsingTitle();
  const colors = useTheme();
  const router = useRouter();
  const { user, profile } = useAuth();
  const { sessions, error: sessionsError, retry: retrySessions } = useSessions();
  const days = useDays(sessions);
  // First content on Home, for the startup timing harness (T539).
  useEffect(() => {
    if (sessions) perfMark('home-content');
  }, [sessions]);
  // The clock ticks every 30 s, and `now()` honours EXPO_PUBLIC_FAKE_NOW for
  // screenshots (see `lib/clock.ts`).
  const clock = useNow();
  const stamp = wallClock(clock, TIME_ZONE);
  const { now, next, usingFallback } = useNowNext(sessions, clock);
  const {
    announcements,
    error: announcementsError,
    retry: retryAnnouncements,
  } = useAnnouncements();
  const { saved, isSaved, error: savedError, retry: retrySaved } = useSavedSessions();
  const { suggestions, retry: retryPeople } = useSuggestions(CAROUSEL_PEOPLE);
  const { threads } = useThreads(user?.uid);
  const { blocked } = useBlocked();
  const unread = totalUnread(threads, user?.uid, blocked);
  const { messagingEnabled } = useAppAccess();
  const { notices, markRead } = useNotifications();
  const unreadNotes = unreadNotices(notices);

  const failure = combineFailures([
    { error: sessionsError, subject: 'what is on now', retry: retrySessions },
    {
      error: announcementsError,
      subject: 'organizer announcements',
      retry: retryAnnouncements,
    },
    { error: savedError, subject: 'your saved sessions', retry: retrySaved },
  ]);

  const openSession = (id: string) =>
    router.push({ pathname: '/agenda/[id]', params: { id } });

  // Pull to refresh re-opens every listener on the screen, and an "Updated"
  // note fades in once it settles (`usePullToRefresh`).
  const { refreshControl, refreshedAt } = usePullToRefresh([
    retrySessions,
    retryAnnouncements,
    retrySaved,
    retryPeople,
  ]);

  // "My day": today's saved sessions, or the next day you saved something on.
  const myDay = useMemo(() => {
    const mine = (sessions ?? []).filter((s) => saved.has(s.id));
    const day = pickDay(
      mine.map((s) => s.day),
      stamp,
    );
    return day ? { day, sessions: mine.filter((s) => s.day === day) } : null;
  }, [sessions, saved, stamp]);

  const preEvent = preEventLine(days[0], stamp, EVENT.shortName);

  const today = clock;
  const eyebrow = `${WEEKDAYS_LONG[today.getDay()]} ${today.getDate()} ${MONTHS[today.getMonth()]}`;
  // The hero is what is on now. Before the first session of a day nothing is
  // on, so it carries the next session instead and the list below continues
  // from there.
  const heroIsNext = now.length === 0;
  // Streaming sessions first, so with parallel tracks live at once the hero
  // carries a stream and every other live one is listed under it (T523).
  const nowOrdered = useMemo(() => orderNow(now, stamp), [now, stamp]);
  const [hero, ...alsoOn] = heroIsNext ? next.slice(0, 1) : nowOrdered;
  const liveToo = heroIsNext || usingFallback ? [] : alsoLive(alsoOn, stamp);
  const alsoNow = alsoOn.filter((s) => !liveToo.includes(s));
  const upNext = heroIsNext ? next.slice(1) : next;
  const countdown = hero && !usingFallback ? heroCountdown(hero, stamp) : null;
  const schedule = scheduleSummary({
    upcoming: upNext,
    heroIsNext,
    saved,
    changes: unreadNotes.length,
    stamp,
    dayLabel: formatDayTab,
  });

  // Entrance order, so each section comes in a beat after the one above.
  let order = 0;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <TabHeader
        collapse={collapse}
        title="Today"
        eyebrow={eyebrow}
        trailing={
          <>
            {messagingEnabled ? <MessagesButton from="home" /> : null}
            <ProfileButton
              name={profile?.name ?? 'Attendee'}
              photoURL={profile?.photoURL}
              company={profile?.company}
              seed={user?.uid}
              interests={profile?.interests}
              onPress={() => router.push('/me/profile')}
            />
          </>
        }
      />

      {/*
        Automatic insets, and explicitly so: iOS only adjusts the first scroll
        view under the tab bar on its own, and without it "See more" sat under
        the bar (T456).
      */}
      <Animated.ScrollView keyboardShouldPersistTaps="handled"
        {...collapse.scrollProps}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingTop: 10, paddingBottom: Spacing.xxl }}
        refreshControl={refreshControl}>
        {failure ? <DataErrorBanner {...failure} /> : null}
        <RefreshedNote stamp={refreshedAt} />
        <TicketLinkOffer />

        {/* Sponsor banner, Home top (T566). Draws nothing when none runs today. */}
        <SponsorBanner placement="home" style={{ marginBottom: 12 }} />

        {preEvent && days[0] ? (
          <Enter index={order++}>
            <PreEventStrip line={preEvent} firstDay={days[0]} />
          </Enter>
        ) : null}

        {hero ? (
          <Enter index={order++}>
            <HeroCard
              session={hero}
              label={heroIsNext ? 'Up next' : usingFallback ? 'Opens with' : 'Happening now'}
              live={!heroIsNext && !usingFallback}
              countdown={countdown}
              onOpen={() => openSession(hero.id)}
              onWatch={
                // The dashboard stamps `streamState` when a stream is running;
                // the pill shows only while that session is on or about to be
                // (T490: it showed 151 days early). The link itself is gated
                // and read on the session screen.
                !usingFallback && canWatchLive(hero, stamp) ? () => openSession(hero.id) : undefined
              }
              onAsk={
                hero.qaEnabled
                  ? () => router.push({ pathname: '/agenda/[id]', params: { id: hero.id, section: 'qa' } })
                  : undefined
              }
            />
          </Enter>
        ) : null}

        {liveToo.length ? (
          <Enter index={order++}>
            {/*
              Every other session streaming now, in view rather than folded
              into the schedule strip: Home does not pick one stream when
              parallel tracks are live.
            */}
            <SectionCard title="Also live now" inset={false} style={{ paddingTop: 8 }}>
              {liveToo.map((s, i, arr) => (
                <SessionCard
                  key={s.id}
                  session={s}
                  saved={isSaved(s.id)}
                  first={i === 0}
                  last={i === arr.length - 1}
                  onPress={() => openSession(s.id)}
                />
              ))}
            </SectionCard>
          </Enter>
        ) : null}

        <Enter index={order++}>
          <ExploreGrid unread={unread} messagingEnabled={messagingEnabled} />
        </Enter>

        <LeaderboardCard />

        {venueMap ? (
          <Enter index={order++}>
            <VenueMapCard />
          </Enter>
        ) : null}

        {schedule ? (
          <Enter index={order++}>
            <ScheduleStrip summary={schedule}>
              {alsoNow.length ? (
                <StripGroup title="Also on now">
                  {alsoNow.map((s, i) => (
                    <SessionCard
                      key={s.id}
                      session={s}
                      saved={isSaved(s.id)}
                      first={i === 0}
                      last={i === alsoNow.length - 1}
                      onPress={() => openSession(s.id)}
                    />
                  ))}
                </StripGroup>
              ) : null}
              {upNext.length ? (
                <StripGroup title={usingFallback || heroIsNext ? 'Then' : 'Up next'}>
                  {upNext.slice(0, STRIP_SESSIONS).map((s, i, arr) => (
                    <SessionCard
                      key={s.id}
                      session={s}
                      saved={isSaved(s.id)}
                      first={i === 0}
                      last={i === arr.length - 1}
                      onPress={() => openSession(s.id)}
                    />
                  ))}
                </StripGroup>
              ) : null}
              {myDay ? (
                <StripGroup
                  title={myDay.day === stamp.slice(0, 10) ? 'My day' : `My day, ${formatDayTab(myDay.day)}`}>
                  <View style={{ paddingHorizontal: Spacing.md }}>
                    <MyDayTimeline
                      sessions={myDay.sessions}
                      stamp={stamp}
                      onOpen={openSession}
                      limit={MY_DAY_ITEMS}
                    />
                  </View>
                </StripGroup>
              ) : null}
              {/*
                Unread notices about sessions the attendee saved (room or time
                moved, session cancelled). Tapping one opens the session and
                marks it read.
              */}
              {unreadNotes.length ? (
                <StripGroup title="Changes to your schedule">
                  {unreadNotes.slice(0, 4).map((n, i, arr) => (
                    <ListRow
                      key={n.id}
                      title={n.body ?? n.title}
                      chevron
                      first={i === 0}
                      last={i === arr.length - 1}
                      onPress={() => {
                        markRead(n.id);
                        const id = n.href?.startsWith('/agenda/') ? n.href.slice('/agenda/'.length) : '';
                        if (id) openSession(id);
                      }}
                    />
                  ))}
                </StripGroup>
              ) : null}
              <View style={{ flexDirection: 'row', gap: Spacing.lg, padding: Spacing.md }}>
                <StripLink label="Full agenda" onPress={() => router.push('/agenda')} />
                <StripLink label="My schedule" onPress={() => router.push('/me/schedule')} />
              </View>
            </ScheduleStrip>
          </Enter>
        ) : null}

        <Enter index={order++}>
          <SuggestedCarousel
            suggestions={suggestions}
            onSeeAll={() => router.push('/people/suggested')}
          />
        </Enter>

        {announcements.length ? (
          <Enter index={order++}>
            <SectionCard title="Announcements" inset={false} style={{ paddingTop: 8 }}>
              {announcements.slice(0, 4).map((a, i, arr) => (
                <ListRow
                  key={a.id}
                  title={a.title}
                  subtitle={a.body}
                  first={i === 0}
                  last={i === arr.length - 1}
                />
              ))}
            </SectionCard>
          </Enter>
        ) : null}

        <EventCard dateRange={formatEventDates(days)} />
      </Animated.ScrollView>
    </View>
  );
}

/**
 * The navy "Happening now" card: the one filled colour card in the app, with
 * the KGC graph mesh at 16% in its top right corner (a PNG, since there is no
 * react-native-svg). Dark mode keeps the navy identity on a deeper fill with a
 * 1pt border instead of going black.
 *
 * "Ask a question" opens the session on its Q&A tab, and is left out when the
 * session has no Q&A.
 */
function HeroCard({
  session,
  label,
  live,
  countdown,
  onOpen,
  onWatch,
  onAsk,
}: {
  session: Session;
  label: string;
  live: boolean;
  /** "Ends in 25 min", "Starts in 12 min". Ticks with the Home clock. */
  countdown: string | null;
  onOpen: () => void;
  /** Present when the session has a live stream. */
  onWatch?: () => void;
  /** Opens the session on its Q&A tab. Absent when the session has no Q&A. */
  onAsk?: () => void;
}) {
  const colors = useTheme();
  const scheme = useScheme();
  const when = formatTimeRange(session.startsAtLocal, session.endsAtLocal);
  const meta = [when, session.roomName].filter(Boolean).join(', ');

  return (
    <View
      style={{
        marginHorizontal: Layout.cardGutter,
        borderRadius: Radius.hero,
        backgroundColor: colors.heroCard,
        borderWidth: HAIRLINE,
        borderColor: colors.heroBorder,
        overflow: 'hidden',
        paddingHorizontal: 20,
        paddingTop: 20,
        paddingBottom: 18,
        gap: 14,
      }}>
      <Image
        source={
          scheme === 'dark'
            ? require('@/assets/images/hero-mesh-dark.png')
            : require('@/assets/images/hero-mesh.png')
        }
        style={{ position: 'absolute', right: -20, top: -10, width: 230, height: 180 }}
        {...DECORATIVE}
      />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {live ? (
          <View
            style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.liveDot }}
            {...DECORATIVE}
          />
        ) : null}
        <Text variant="subhead" style={{ fontWeight: '600', color: colors.heroMuted }}>
          {label}
        </Text>
        {countdown ? (
          <View
            style={{
              marginLeft: 'auto',
              paddingHorizontal: 10,
              paddingVertical: 3,
              borderRadius: Radius.pill,
              backgroundColor: colors.heroPillFill,
            }}
            accessibilityLiveRegion="polite">
            <Text variant="label" style={{ color: colors.onHero }}>
              {countdown}
            </Text>
          </View>
        ) : null}
      </View>
      <View style={{ gap: 6, maxWidth: 300 }}>
        <Text
          variant="title2"
          accessibilityRole="header"
          style={{ fontSize: 21, color: colors.onHero }}>
          {session.title}
        </Text>
        {meta ? (
          <Text variant="callout" style={{ fontSize: 14, color: colors.heroMuted }}>
            {meta}
          </Text>
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <HeroPill label="Open session" primary onPress={onOpen} />
        {onWatch ? (
          <HeroPill
            label="Watch live"
            icon="play.rectangle"
            onPress={onWatch}
            accessibilityLabel={`Watch ${session.title} live`}
          />
        ) : null}
        {onAsk ? (
          <HeroPill
            label="Ask a question"
            onPress={onAsk}
            accessibilityLabel={`Ask a question in ${session.title}`}
          />
        ) : null}
      </View>
    </View>
  );
}

function HeroPill({
  label,
  icon,
  primary,
  onPress,
  accessibilityLabel,
}: {
  label: string;
  icon?: IconName;
  primary?: boolean;
  onPress: () => void;
  accessibilityLabel?: string;
}) {
  const colors = useTheme();
  const slop = (HIT_TARGET - PILL_HEIGHT) / 2;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      hitSlop={{ top: slop, bottom: slop, left: 0, right: 0 }}
      style={({ pressed }) => ({
        minHeight: PILL_HEIGHT,
        paddingHorizontal: 16,
        paddingVertical: 6,
        borderRadius: PILL_HEIGHT / 2,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        backgroundColor: primary ? colors.heroButton : colors.heroPillFill,
        opacity: pressed ? 0.8 : 1,
        ...webSlop({}, { top: slop, bottom: slop }),
      })}>
      {icon ? (
        <Icon name={icon} size={15} color={primary ? colors.onHeroButton : colors.onHero} />
      ) : null}
      <Text
        variant="callout"
        style={{
          fontSize: 14,
          fontWeight: '600',
          color: primary ? colors.onHeroButton : colors.onHero,
        }}>
        {label}
      </Text>
    </Pressable>
  );
}

/** A titled group inside the open schedule strip. */
function StripGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={{ paddingTop: Spacing.sm }}>
      <Text
        variant="label"
        tone="secondary"
        accessibilityRole="header"
        style={{ paddingHorizontal: Spacing.md, paddingBottom: 4, textTransform: 'uppercase' }}>
        {title}
      </Text>
      {children}
    </View>
  );
}

function StripLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="link"
      hitSlop={LINK_SLOP}
      style={({ pressed }) => ({ minHeight: LINK_HEIGHT, justifyContent: 'center', opacity: pressed ? 0.4 : 1 })}>
      <Text variant="callout" tone="tint" style={{ fontWeight: '500' }}>
        {label}
      </Text>
    </Pressable>
  );
}

interface Resource {
  label: string;
  icon: IconName;
  onPress: () => void;
  badge?: string;
}

/**
 * Explore: four across, a 56pt white tile with an accent glyph over a 12pt
 * label. The first seven are the resources people reach for most; More opens
 * the rest in place.
 *
 * Exactly one tile can carry a dot, Messages, when the inbox has unread
 * threads: it is the only "new since you last looked" signal the app computes.
 * The dot is decorative and the state is spoken in the tile's label.
 *
 * Tile width is arithmetic, not a percentage: React Native has no `calc()`, so
 * a percentage plus a gap overflows the row.
 */
function ExploreGrid({
  unread,
  messagingEnabled,
}: {
  unread: number;
  messagingEnabled: boolean;
}) {
  const venueMap = useVenueMapAvailable();
  // The tile exists only while there is a hotel to show (T610).
  const { hotels } = useHotels();
  const colors = useTheme();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const [more, setMore] = useState(false);
  const columnWidth = Math.floor((width - Layout.cardGutter * 2) / GRID_COLUMNS);

  const feature = (f: 'qa' | 'polls') => () =>
    router.push({ pathname: '/home/session-feature', params: { feature: f } });
  const people = (segment: string) => () => router.push({ pathname: '/people', params: { segment } });

  // Watch sits in the first row: a remote attendee's whole conference goes
  // through it, and it was the last tile behind More. Polls moved to More: it
  // opens the same session picker as Q&A, which stays in the first row.
  const first: Resource[] = [
    { label: 'Q&A', icon: 'questionmark.circle', onPress: feature('qa') },
    { label: 'Watch', icon: 'play.rectangle', onPress: () => router.push('/home/watch') },
    { label: 'Speakers', icon: 'mic', onPress: people('speakers') },
    { label: 'Attendees', icon: 'person.2', onPress: people('attendees') },
    { label: 'Sponsors', icon: 'star', onPress: () => router.push('/people/sponsors' as Href) },
    // Exhibitors are in the Sponsors list since T523, tagged; My schedule
    // takes the tile so the first rows stay full.
    { label: 'My schedule', icon: 'calendar', onPress: () => router.push('/me/schedule') },
    ...(venueMap
      ? [{ label: 'Venue map', icon: 'mappin', onPress: () => router.push('/map' as Href) } as Resource]
      : []),
  ];
  const rest: Resource[] = [
    { label: 'Polls', icon: 'chart.bar', onPress: feature('polls') },
    { label: 'Documents', icon: 'doc', onPress: () => router.push('/home/documents') },
    {
      label: 'Community',
      icon: 'bubble.left.and.bubble.right',
      onPress: () => router.push('/community'),
    },
    ...(messagingEnabled
      ? [
          {
            label: 'Messages',
            icon: 'bubble.left',
            onPress: () => router.push({ pathname: '/messages', params: { from: 'home' } }),
            badge: unread ? `${unread} unread` : undefined,
          } as Resource,
        ]
      : []),
    { label: 'My profile', icon: 'person.crop.circle', onPress: () => router.push('/me/profile') },
    { label: 'Logistics', icon: 'mappin.and.ellipse', onPress: () => router.push('/home/logistics') },
    ...(hotels?.length
      ? [{ label: 'Hotels', icon: 'bed.double', onPress: () => router.push('/home/hotels' as Href) } as Resource]
      : []),
    { label: 'Surveys', icon: 'list.bullet.clipboard', onPress: () => router.push('/home/surveys') },
  ];
  const tiles: Resource[] = more
    ? [...first, ...rest]
    : [...first, { label: 'More', icon: 'ellipsis', onPress: () => setMore(true) }];

  return (
    <View>
      <Text
        variant="title2"
        accessibilityRole="header"
        style={{ paddingHorizontal: Layout.titleGutter, paddingTop: Layout.sectionTop, paddingBottom: 12 }}>
        Explore
      </Text>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          paddingHorizontal: Layout.cardGutter,
          rowGap: 16,
        }}>
        {tiles.map((r) => (
          <Pressable
            key={r.label}
            onPress={r.onPress}
            accessibilityRole="button"
            accessibilityLabel={r.badge ? `${r.label}, ${r.badge}` : r.label}
            style={{ width: columnWidth, alignItems: 'center', gap: 8 }}>
            {({ pressed }) => (
              <>
                <View
                  style={{
                    width: TILE,
                    height: TILE,
                    borderRadius: Radius.lg,
                    borderWidth: HAIRLINE,
                    borderColor: colors.hairline,
                    backgroundColor: pressed ? colors.surfacePressed : colors.surface,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}>
                  <Icon name={r.icon} size={24} weight="regular" color={colors.tint} />
                  {r.badge ? (
                    <View
                      style={{
                        position: 'absolute',
                        top: -3,
                        right: -3,
                        width: 12,
                        height: 12,
                        borderRadius: 6,
                        backgroundColor: colors.alert,
                        borderWidth: 2,
                        borderColor: colors.background,
                      }}
                      {...DECORATIVE}
                    />
                  ) : null}
                </View>
                <Text variant="caption" style={{ textAlign: 'center', paddingHorizontal: 2 }}>
                  {r.label}
                </Text>
              </>
            )}
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/**
 * The event at the foot of Home: name, venue, dates, the organizer's banner
 * when one is saved on the dashboard's App Branding, and the description
 * behind See more. Times everywhere are the event's own zone, and the card
 * says so.
 */
function EventCard({ dateRange: agendaDates }: { dateRange: string }) {
  const { event, branding } = useEventSettings();
  const [expanded, setExpanded] = useState(false);
  const dateRange = event.datesSaved ? event.datesShort : agendaDates || event.datesShort;

  return (
    <SectionCard title={event.name} inset={false} style={{ paddingTop: 8 }}>
      {branding.bannerUrl ? (
        <Image
          source={{ uri: branding.bannerUrl }}
          style={{ width: '100%', height: BANNER_HEIGHT }}
          resizeMode="cover"
          {...DECORATIVE}
        />
      ) : null}
      <View style={{ padding: Spacing.md, gap: Spacing.sm }}>
        <View style={{ gap: 2 }}>
          <Text variant="subhead" tone="secondary">
            {event.venue}
          </Text>
          {dateRange ? (
            <Text variant="subhead" tone="secondary">
              {dateRange}
            </Text>
          ) : null}
          <Text variant="subhead" tone="secondary">
            Displaying time in the event’s time zone
          </Text>
        </View>
        <Text
          variant="paragraph"
          tone="body"
          numberOfLines={expanded ? undefined : DESCRIPTION_COLLAPSED_LINES}>
          {EVENT_DESCRIPTION}
        </Text>
        <Pressable
          onPress={() => setExpanded((v) => !v)}
          accessibilityRole="button"
          accessibilityLabel={
            expanded ? 'See less of the event description' : 'See more of the event description'
          }
          accessibilityState={{ expanded }}
          hitSlop={LINK_SLOP}
          style={({ pressed }) => ({
            alignSelf: 'flex-start',
            justifyContent: 'center',
            minHeight: LINK_HEIGHT,
            opacity: pressed ? 0.4 : 1,
            ...webSlop({}, LINK_SLOP),
          })}>
          <Text variant="callout" tone="tint" style={{ fontWeight: '500' }}>
            {expanded ? 'See less' : 'See more'}
          </Text>
        </Pressable>
      </View>
    </SectionCard>
  );
}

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
 * `['2027-05-03', …, '2027-05-07']` → `May 3 – 7, 2027`.
 *
 * Derived from the agenda rather than stored, because `EVENT` in `@kgc/shared`
 * carries no dates and adding them there would create a second source of truth
 * for something the sessions already state. An empty or malformed list yields
 * `''` and the line is dropped, never a throw: this renders inside the banner,
 * where throwing unmounts the screen rather than blanking one label.
 */
function formatEventDates(days: string[]): string {
  const first = parseDay(days[0]);
  const last = parseDay(days[days.length - 1]);
  if (!first || !last) return '';

  if (first.y === last.y && first.m === last.m && first.d === last.d) {
    return `${MONTHS[first.m - 1]} ${first.d}, ${first.y}`;
  }
  if (first.y === last.y && first.m === last.m) {
    return `${MONTHS[first.m - 1]} ${first.d} to ${last.d}, ${first.y}`;
  }
  if (first.y === last.y) {
    return `${MONTHS[first.m - 1]} ${first.d} to ${MONTHS[last.m - 1]} ${last.d}, ${first.y}`;
  }
  return (
    `${MONTHS[first.m - 1]} ${first.d}, ${first.y} to ` +
    `${MONTHS[last.m - 1]} ${last.d}, ${last.y}`
  );
}

function parseDay(day: string | undefined): { y: number; m: number; d: number } | null {
  const [y, m, d] = (day ?? '').split('-').map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  if (m < 1 || m > 12) return null;
  return { y, m, d };
}

/**
 * The leaderboard on Home (T555), Whova-style: your place and points, one tap
 * from the board. Only while the organizers have gamification on.
 */
function LeaderboardCard() {
  const colors = useTheme();
  const router = useRouter();
  const { settings } = useGamification();
  const { score } = useMyScore();
  if (!settings.enabled) return null;
  const line = score?.rank
    ? `You: #${score.rank}, ${score.points} points`
    : score?.points
      ? `${score.points} points`
      : 'Earn points by taking part';
  return (
    <Pressable
      onPress={() => router.push('/home/leaderboard' as Href)}
      accessibilityRole="button"
      accessibilityLabel={`Leaderboard. ${line}`}
      testID="home-leaderboard"
      style={({ pressed }) => ({
        marginHorizontal: Layout.cardGutter,
        marginTop: Layout.sectionTop,
        padding: 16,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        borderRadius: Radius.lg,
        borderWidth: HAIRLINE,
        borderColor: colors.hairline,
        backgroundColor: pressed ? colors.surfacePressed : colors.surface,
      })}>
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: Radius.md,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.accentSoft,
        }}>
        <Icon name="trophy" color={colors.tint} size={22} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="heading">Leaderboard</Text>
        <Text variant="callout" tone="secondary">
          {line}
        </Text>
      </View>
      <Chevron />
    </Pressable>
  );
}
