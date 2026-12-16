import { useEffect, useMemo, useState } from 'react';
import { Linking, Pressable, Share, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useLocalSearchParams } from 'expo-router';
import {
  doc,
  getDoc,
  getDocFromCache,
  onSnapshot,
  type DocumentSnapshot,
} from 'firebase/firestore';

import {
  COLLECTIONS,
  chatEnabledFor,
  qaAutoApproveFor,
  googleCalendarUrl,
  outlookCalendarUrl,
  sessionCalendarPath,
  sessionSponsor,
  type SessionDoc,
  type SpeakerDoc,
  type WithId,
} from '@kgc/shared';

import { DataError } from '@/components/data-error';
import { EmptyState } from '@/components/empty-state';
import { DECORATIVE, webSlop } from '@/components/a11y';
import { Avatar } from '@/components/avatar';
import { BottomSheet } from '@/components/bottom-sheet';
import { Button, SquareIconButton } from '@/components/button';
import { Chevron, Icon, type IconName } from '@/components/icon';
import { ListRow, SectionHeader } from '@/components/list-row';
import { PushedHeader } from '@/components/pushed-header';
import { SessionChat } from '@/components/session-chat';
import { SessionPoll } from '@/components/session-poll';
import { SessionQA } from '@/components/session-qa';
import { SessionWatch } from '@/components/session-watch';
import { SponsoredChip } from '@/components/sponsors/sponsored-chip';
import { Screen } from '@/components/screen';
import { useKeyboardScroll } from '@/hooks/use-keyboard-scroll';
import { SkeletonBlock, SkeletonScreen, SkeletonText } from '@/components/skeleton';
import { Text } from '@/components/text';
import { FindRoomLink } from '@/components/venue/find-on-map';
import { SITE_ORIGIN } from '@/config/event';
import { isDemoConference } from '@/lib/conference/conference';
import { HAIRLINE, HIT_TARGET, Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { kindLabel, linkHost, openable, useDocuments } from '@/lib/data/documents';
import { fixtureSession, formatDayLong, formatTimeRange } from '@/lib/data/sessions';
import { fixtureSpeaker, useSponsors } from '@/lib/data/directory';
import { sessionShareContent } from '@/lib/data/session-share';
import { useEventSettings } from '@/lib/data/event-settings';
import { useSavedSessions } from '@/lib/data/saved-sessions';
import { useQuestions } from '@/lib/data/qa';
import { useSessionSeat } from '@/lib/data/session-seats';
import { refreshCredentials } from '@/lib/data/errors';
import { getDb } from '@/lib/firebase/client';

type Session = WithId<SessionDoc>;
type Speaker = WithId<SpeakerDoc>;

function speakerRef(id: string) {
  return doc(getDb(), COLLECTIONS.speakers, id);
}

/**
 * The cached copy of a speaker, or `null` if the phone does not hold one.
 *
 * This exists because `getDoc` is not the cheap read it looks like. It listens
 * with `waitForSyncWhenOnline`, so it deliberately ignores a perfectly good
 * cached copy and waits for the server — and when the server does not answer it
 * waits out the SDK's whole ten-second offline timeout before rejecting with
 * `unavailable`. That is ten seconds of missing bios, for data already on the
 * device, every time you reopen a session you have looked at before.
 *
 * A cache miss costs nothing: `getDocFromCache` fails locally and immediately.
 */
async function cachedSpeaker(id: string) {
  try {
    return await getDocFromCache(speakerRef(id));
  } catch {
    return null;
  }
}

async function serverSpeaker(id: string) {
  try {
    return await getDoc(speakerRef(id));
  } catch {
    return null;
  }
}

function toSpeakers(docs: (DocumentSnapshot | null)[]): Speaker[] {
  return docs
    .filter((d): d is DocumentSnapshot => Boolean(d?.exists()))
    .map((d) => ({ id: d.id, ...d.data() }) as Speaker);
}

interface CalendarLinks {
  google: string;
  outlook: string;
  /** The website's `.ics` route, absolute — the app never generates the file. */
  ics: string;
}

/**
 * The three destinations "Add to My Calendar" can send a session to, or `null`
 * when this session cannot honestly be offered.
 *
 * ── Why nothing here is a native calendar write ─────────────────────────────
 *
 * Writing straight into the phone's calendar wants `expo-calendar`, and
 * `AGENTS.md` gotcha 1 pins this project to the fixed set of native modules
 * Expo Go ships so the app stays openable without a development build. It would
 * also do nothing at all on the web target, which the app still exports to.
 * Three URLs opened with `Linking` behave the same in Expo Go, in a real build
 * and in a browser.
 *
 * ── Why the builders come from `@kgc/shared` ────────────────────────────────
 *
 * They are the same functions the website's `/agenda` dialog calls, moved out of
 * `apps/web` the day this screen needed them. A second copy of the wall clock to
 * UTC conversion would be a second answer to "when is the keynote", and the two
 * would disagree silently — nothing renders wrong, the attendee just arrives an
 * hour late. `AGENTS.md` makes the identical argument about `ensureRegistration`.
 *
 * ── Two reasons this returns `null` ─────────────────────────────────────────
 *
 * The `.ics` route serves `status === 'published' && !deletedAt` only, so for a
 * draft or cancelled session two of the three destinations would work and the
 * third would 404. And the builders throw on a session whose stored wall clocks
 * are malformed or inverted — deliberately, because an entry at a guessed hour
 * is worse than no entry. Either way the control is not drawn, rather than drawn
 * and then failing under the attendee's thumb.
 */
function calendarLinks(session: Session): CalendarLinks | null {
  if (session.status !== 'published') return null;

  try {
    // Stated once and passed to all three, so the two compose links and the
    // download cannot end up naming different hosts. `SITE_ORIGIN` and not the
    // builders' own `publicSiteOrigin()` default: that one reads a server
    // variable the phone does not have, so it cannot follow a build that points
    // this app at another host. See `SITE_ORIGIN`'s docblock.
    const origin = SITE_ORIGIN;
    const entry = {
      id: session.id,
      title: session.title,
      description: session.description,
      startsAtLocal: session.startsAtLocal,
      endsAtLocal: session.endsAtLocal,
      roomName: session.roomName,
      trackName: session.primaryTrackName,
      speakerNames: session.speakerNames,
    };

    return {
      google: googleCalendarUrl(entry, { origin }),
      outlook: outlookCalendarUrl(entry, { origin }),
      ics: `${origin}${sessionCalendarPath(session.id)}`,
    };
  } catch (e) {
    console.warn('[agenda] session cannot become a calendar entry:', session.id, e);
    return null;
  }
}

/**
 * Which calendar, asked once.
 *
 * ⚠️ This is **not** "Add to My Agenda". That control is above it, it writes
 * `users/{uid}/savedSessions`, and it is the app's own schedule. Whova ships
 * both features under names one word apart and the comment on the button above
 * records that the two labels for *that* action were already confused once; this
 * one keeps a different verb phrase, a different glyph (`calendar`, not
 * `calendar.badge.plus`) and a secondary weight, so nothing about it reads as a
 * second way to do the same thing.
 *
 * One button opening a chooser rather than three buttons in a row, which is the
 * shape Whova's own web client uses. The website puts three links side by side
 * instead, and says why: its dialog is already open, so a chooser there would be
 * a dialog inside a dialog. Here there is no dialog, the screen's vertical
 * budget is already spent on the primary action, the description, polls, Q&A and
 * the speaker cards, and three full-width buttons stacked under the one that
 * matters would bury it.
 *
 * A `Modal` rather than a bottom-sheet library, for the reason `TrackSheet`
 * gives on the agenda list: the app has two already, this needs no gesture, and
 * three rows fit.
 */
function CalendarSheet({
  visible,
  links,
  title,
  onClose,
}: {
  visible: boolean;
  links: CalendarLinks;
  /** The session's own title, so the rows can say what they are adding. */
  title: string;
  onClose: () => void;
}) {
  const colors = useTheme();
  const demo = isDemoConference();

  // `openURL` rejects on an address the platform cannot handle — a phone with no
  // browser, an OS that refuses the scheme. Out of a press handler that would be
  // an unhandled rejection, which is a red box in development and silence here.
  const open = (url: string) => {
    onClose();
    Linking.openURL(url).catch((e: unknown) => {
      console.warn('[agenda] could not open calendar link', e);
    });
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      backdropLabel="Close calendar options"
      testID="calendar-sheet"
      style={{ backgroundColor: colors.background, paddingBottom: Spacing.xl, gap: Spacing.md }}>
      <Text
        variant="title3"
        accessibilityRole="header"
        style={{
          paddingHorizontal: Layout.titleGutter,
          paddingTop: Spacing.sm,
        }}>
        Add to calendar
      </Text>

      <View style={{ marginHorizontal: Layout.cardGutter }}>
        <ListRow
          title="Google Calendar"
          trailing={<Chevron />}
          first
          onPress={() => open(links.google)}
        />
        <ListRow
          title="Outlook.com"
          trailing={<Chevron />}
          last={demo}
          onPress={() => open(links.outlook)}
        />
        {/* The .ics file is served from the live website, which has no demo sessions (T522). */}
        {demo ? null : <ListRow
          // Apple Calendar is the one most attendees on this screen are
          // holding, so it leads the label — but the file is a plain `.ics`
          // and opens in anything, which the subtitle says rather than
          // leaving Android readers to guess the row is not for them.
          title="Apple Calendar or other"
          subtitle={`Downloads an .ics file for ${title}.`}
          trailing={<Chevron />}
          last
          onPress={() => open(links.ics)}
        />}
      </View>

      {/* The same sentence the website prints under its three links. The
          entries carry UTC instants, so every calendar app shows them in the
          reader's own zone — correct, and the moment somebody joining from
          London wonders whether the agenda lied to them. */}
      <Text variant="subhead" tone="tertiary" style={{ paddingHorizontal: Layout.titleGutter }}>
        Your calendar shows times in your own time zone.
      </Text>
    </BottomSheet>
  );
}

/**
 * Session detail — the hub. Everything session-scoped hangs off this screen:
 * materials, Q&A, polls and feedback all land here later.
 *
 * Subscribed rather than fetched, so a room change made in the organizer console
 * updates this screen while an attendee is standing in a corridor reading it.
 * That is the demo's key beat and it is also the thing that actually goes wrong
 * at conferences.
 */
export default function SessionDetailScreen() {
  const { id, section: tabParam } = useLocalSearchParams<{ id: string; section?: string }>();
  const colors = useTheme();
  const [tab, setTab] = useState<SessionTab>(asTab(tabParam));
  // The Q&A and chat boxes sit under the player and the tabs, often low on
  // the page. iOS's own inset scrolls only the caret clear of the keys, which
  // left Send under the suggestion bar; this reveals the whole row (T564).
  const kb = useKeyboardScroll();
  // A link that arrives while this screen is mounted (Home's "Ask a
  // question", a notification) moves the tab: state that follows a prop,
  // applied during render rather than in an effect.
  const [appliedTab, setAppliedTab] = useState(tabParam);
  if (tabParam !== appliedTab) {
    setAppliedTab(tabParam);
    if (tabParam) setTab(asTab(tabParam));
  }
  const { isSaved, toggle } = useSavedSessions();

  const [session, setSession] = useState<Session | null>(null);
  const [speakers, setSpeakers] = useState<Speaker[]>([]);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [choosingCalendar, setChoosingCalendar] = useState(false);
  // A capped or ticket-restricted session: the count, the caller's own place,
  // and whatever the last press was refused with.
  const seat = useSessionSeat(session);
  const [seatMessage, setSeatMessage] = useState<string | null>(null);
  const [seatBusy, setSeatBusy] = useState(false);
  // The handouts on this talk. A failure here is deliberately not surfaced —
  // the section simply does not appear, and the session's own detail, which is
  // what the reader came for, is unaffected.
  const { documents } = useDocuments();
  // "Sponsored by" (T523), from the sponsor document rather than a copy on the
  // session, so a hidden sponsor's chip goes and a new logo shows at once.
  const { byId: sponsorsById } = useSponsors();
  const { branding } = useEventSettings();
  // The count beside the Q&A tab, as the design has it ("Q&A 14"). The same
  // query the Q&A tab itself listens to, so the SDK shares one listener.
  const { questions: tabQuestions } = useQuestions(session?.qaEnabled ? id : undefined);
  const sessionMaterials = (documents ?? []).filter((d) => d.sessionId === id && openable(d));

  useEffect(() => {
    if (!id) return;
    setError(null);
    // Cleared per subscription, not just on mount. This screen is reused when one
    // session pushes another, so a `missing` left over from the previous id
    // reported the new session as withdrawn before its first snapshot arrived.
    setMissing(false);
    // A sample session (the real programme is empty) comes from the bundle,
    // never from Firestore. See `fixture-fallback-core.ts`.
    const sample = fixtureSession(id);
    if (sample) {
      setSession(sample);
      return;
    }
    return onSnapshot(
      doc(getDb(), COLLECTIONS.sessions, id),
      (snap) => {
        if (!snap.exists()) {
          // `fromCache` is the whole difference between "this session was
          // withdrawn" and "this phone cannot reach the server". The SDK gives
          // the backend ten seconds and then hands the listener whatever the
          // local cache holds — for a session the agenda list has not loaded,
          // that is an *absent* document. Taking that at face value put
          // "Session not found — it may have been removed from the programme"
          // in front of attendees standing outside a room the session was
          // running in, and it is the one wrong answer worse than no answer.
          // A server-confirmed absence is the only absence worth believing.
          if (!snap.metadata.fromCache) setMissing(true);
          return;
        }
        setSession({ id: snap.id, ...snap.data() } as Session);
      },
      // This observer was missing entirely, and without one the SDK rethrows
      // asynchronously and React unmounts the whole tree — one refused session
      // took the tab bar down with it. This listener stays hand-rolled rather
      // than moving to `useDocument` only because it reads `snap.metadata`.
      (e) => {
        console.warn('[firestore] session listener failed:', e.code, e.message);
        setError(e as Error);
      },
    );
  }, [id, attempt]);

  const retry = () => {
    setError(null);
    // Claims reach the SDK only through a new token — see `refreshCredentials`.
    void refreshCredentials().then(() => setAttempt((n) => n + 1));
  };

  const speakerIds = session?.speakerIds;
  useEffect(() => {
    if (!speakerIds?.length) {
      setSpeakers([]);
      return;
    }
    const samples = speakerIds.map(fixtureSpeaker).filter((s): s is Speaker => s !== null);
    if (samples.length) {
      setSpeakers(samples);
      return;
    }
    // Fetched one by one rather than with a `documentId() in [...]` query.
    // Sessions have one to three speakers, so this is the same number of reads,
    // it has no 30-item cap, and it cannot silently return nothing the way the
    // `in` form did here — which fell back to the cached names and quietly
    // dropped every bio.
    let live = true;
    // Cache first, then the server. The cache pass is what stops a revisit — or
    // a visit on venue wifi — from showing bare names for ten seconds while
    // `getDoc` waits out the SDK's offline timeout for documents the phone
    // already has. The server pass then replaces them, because a bio edited in
    // the console has to win over the copy on the device.
    (async () => {
      const fromCache = toSpeakers(await Promise.all(speakerIds.map(cachedSpeaker)));
      if (live && fromCache.length) setSpeakers(fromCache);

      // Each read is caught on its own. An uncaught rejection here is an
      // unhandled promise — a red box in development and silence in production —
      // and one unreadable speaker would drop the other two. What survives is
      // the denormalised `speakerNames` fallback below: the names still show,
      // the bios do not, which is a visible degradation rather than a blank.
      const fromServer = toSpeakers(await Promise.all(speakerIds.map(serverSpeaker)));
      if (!live) return;
      // Never trade down. A refused or timed-out server pass returns nulls, and
      // overwriting the cached bios with those would make a working screen worse
      // the moment the network went.
      if (fromServer.length >= fromCache.length) setSpeakers(fromServer);
    })();
    return () => {
      live = false;
    };
  }, [speakerIds]);

  // Above the early returns for the same reason the header is: hooks cannot sit
  // behind a conditional. Recomputed on every snapshot, which is what makes a
  // room change made in the console reach the calendar entry as well as the
  // screen — the two compose URLs carry the room in their body.
  const calendar = useMemo(() => (session ? calendarLinks(session) : null), [session]);

  // The header goes above the early returns, not inside the success branch.
  // A link opened cold spends a second or two in `!session` and a removed
  // session stays in `missing` for good; drawn only on success, the back
  // button was missing in exactly the two states you most need it.
  const header = (
    <PushedHeader
      backTitle="Agenda"
      backHref="/agenda"
      headerRight={() => (session ? <ShareButton session={session} agendaPublic={branding.showAgenda} /> : null)}
    />
  );

  // Before the error branch: "Session not found — it may have been removed from
  // the programme" is a specific and reassuring account of a refused read, and it
  // is the sentence that sends someone away from a room the session is still in.
  if (error) {
    return (
      <>
        {header}
        <Screen grouped>
          <DataError error={error} subject="this session" onRetry={retry} />
        </Screen>
      </>
    );
  }
  if (missing) {
    return (
      <>
        {header}
        <Screen grouped>
          <EmptyState title="Session not found" message="It may have been removed from the programme." />
        </Screen>
      </>
    );
  }
  if (!session) {
    // This used to be an empty `View`, on the argument that the agenda list has
    // already been rendered from cache so a flash of loading chrome reads as
    // slower than a brief blank. The argument holds for a brief blank and this
    // wait is not reliably brief: a session the list has not cached gets nothing
    // at all until the SDK's ten-second offline timer fires. Fifteen seconds of
    // nothing after a tap reads as a crash, and the recovery an attendee tries
    // is to back out and tap again, which starts the clock over.
    //
    // The shape mirrors the real screen below — track label, title, time, room,
    // the primary action, a paragraph — so nothing jumps when the data lands.
    return (
      <>
        {header}
        <Screen grouped>
          <SkeletonScreen
            label="session details"
            slowNotice="Still loading. Check your connection.">
            <View style={{ gap: Spacing.sm }}>
              <SkeletonBlock width="35%" height={12} />
              <SkeletonBlock width="90%" height={26} />
              <SkeletonBlock width="70%" height={26} />
              <SkeletonBlock width="55%" height={16} />
              <SkeletonBlock width="40%" height={16} />
            </View>
            <SkeletonBlock height={HIT_TARGET + Spacing.sm} radius={Radius.md} />
            <View style={{ gap: Spacing.sm }}>
              <SkeletonBlock width="25%" height={16} />
              <SkeletonText lines={4} />
            </View>
          </SkeletonScreen>
        </Screen>
      </>
    );
  }

  // With a cap or a ticket list, being in the agenda means holding a place. A
  // bookmark from before the session was capped does not count as one.
  const saved = seat.gated ? seat.mine !== null : isSaved(session.id);
  const seated = seat.gated ? seat.mine === 'seated' : saved;
  const onToggle = async () => {
    if (!seat.gated) {
      void toggle(session.id, session);
      return;
    }
    if (seatBusy) return;
    setSeatBusy(true);
    setSeatMessage(null);
    const result = await toggle(session.id, session);
    // A waitlist place is not a refusal; the lines under the button say it.
    setSeatMessage(result.ok ? null : result.message);
    setSeatBusy(false);
  };
  const tabs: { key: SessionTab; label: string; count?: number }[] = [
    { key: 'about', label: 'About' },
    ...(session.qaEnabled
      ? [{ key: 'qa' as const, label: 'Q&A', count: tabQuestions?.length || undefined }]
      : []),
    ...(session.pollsEnabled ? [{ key: 'poll' as const, label: 'Poll' }] : []),
    // Session chat (T555), Whova's third tab beside Q&A and polls. Shown while
    // the organizers leave it on; an attendee the stream's ticket list leaves
    // out is told so by the chat itself. A bundled sample session has no
    // Firestore document to chat under.
    ...(chatEnabledFor(session) && !fixtureSession(session.id) ? [{ key: 'chat' as const, label: 'Chat' }] : []),
  ];
  const current = tabs.some((t) => t.key === tab) ? tab : 'about';
  const sponsor = sessionSponsor(session, sponsorsById);
  const speakerList = speakers.length
    ? speakers
    : (session.speakerNames ?? []).map((n) => ({ id: '', name: n }) as Speaker);

  return (
    <>
      {header}
      <Screen
        avoidKeyboard
        scrollRef={kb.ref}
        scrollProps={kb.scrollProps}
        padded={false}
        contentStyle={{ gap: 0, paddingBottom: Spacing.xxl }}>
        <View style={{ paddingHorizontal: Layout.titleGutter, paddingTop: 6, gap: 12 }}>
          {session.primaryTrackName ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
              <View
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 4,
                  backgroundColor: session.primaryTrackColor ?? colors.teal,
                }}
                {...DECORATIVE}
              />
              <Text variant="subhead" tone="teal" style={{ fontWeight: '600' }}>
                {session.primaryTrackName}
              </Text>
            </View>
          ) : null}
          <Text variant="title" accessibilityRole="header">
            {session.title}
          </Text>
          {sponsor ? <SponsoredChip sponsor={sponsor} /> : null}
          <View style={{ gap: 8, paddingTop: 2 }}>
            <MetaLine icon="clock">
              {[formatDayLong(session.day), formatTimeRange(session.startsAtLocal, session.endsAtLocal)]
                .filter(Boolean)
                .join(', ')}
            </MetaLine>
            {session.roomName ? <MetaLine icon="mappin">{session.roomName}</MetaLine> : null}
            <FindRoomLink roomId={session.roomId} roomName={session.roomName} />
          </View>
          {session.status === 'cancelled' ? (
            <Text tone="danger" variant="heading">
              This session has been cancelled.
            </Text>
          ) : null}
          {/* Who the session is for, when it is limited to a ticket type. */}
          {seat.ticketLine ? <Text variant="callout" tone="secondary">{seat.ticketLine}</Text> : null}
        </View>

        {/*
          Add to agenda, or the seat control for a capped or ticket-limited
          session; the square button beside it opens the calendar choices.
        */}
        <View style={{ flexDirection: 'row', gap: 10, paddingHorizontal: Layout.titleGutter, paddingTop: 18 }}>
          <Button
            label={seat.gated ? seat.buttonLabel : saved ? 'In your agenda' : 'Add to agenda'}
            accessibilityLabel={
              seat.gated ? seat.buttonLabel : saved ? 'Remove from your agenda' : 'Add to your agenda'
            }
            icon={seat.barred ? undefined : seated ? 'checkmark' : 'plus'}
            variant={saved || seat.barred ? 'secondary' : 'primary'}
            disabled={seat.barred || (seat.gated && !seat.ready)}
            busy={seatBusy}
            onPress={onToggle}
            style={{ flex: 1 }}
          />
          {calendar ? (
            <SquareIconButton
              icon="calendar"
              label="Add to calendar"
              onPress={() => setChoosingCalendar(true)}
            />
          ) : null}
        </View>

        {seat.gated && !seat.barred && (seat.seatLine || seat.mySeatLine || seatMessage) ? (
          <View style={{ gap: Spacing.xs, paddingHorizontal: Layout.titleGutter, paddingTop: 10 }}>
            {seatMessage ? <Text tone="danger">{seatMessage}</Text> : null}
            {seat.mySeatLine ? <Text>{seat.mySeatLine}</Text> : null}
            {seat.seatLine ? <Text tone="secondary">{seat.seatLine}</Text> : null}
          </View>
        ) : null}

        {/*
          The video sits above the tabs, not inside About (T540), so it keeps
          playing while somebody reads or asks questions: Q&A and polls are
          under the player, the way a livestream is watched. It renders
          nothing for the sessions that have no stream or recording.
        */}
        <SessionWatch session={session} style={{ paddingHorizontal: Spacing.md, paddingTop: 16 }} />

        {tabs.length > 1 ? (
          <UnderlineTabs tabs={tabs} value={current} onChange={setTab} />
        ) : (
          <View style={{ height: 8 }} />
        )}

        {current === 'about' ? (
          <View style={{ gap: 0, paddingTop: 16 }}>
            {session.description ? (
              <Text variant="paragraph" tone="body" style={{ paddingHorizontal: Layout.titleGutter, paddingTop: 4 }}>
                {session.description}
              </Text>
            ) : null}
            {speakerList.length ? (
              <View style={{ paddingHorizontal: Layout.cardGutter, paddingTop: 18, gap: 10 }}>
                {speakerList.map((sp, i) => (
                  <SpeakerRow key={sp.id || `${sp.name}-${i}`} speaker={sp} />
                ))}
              </View>
            ) : null}
            {sessionMaterials.length ? (
              <View style={{ paddingTop: 8 }}>
                <SectionHeader>Materials</SectionHeader>
                {sessionMaterials.map((d, i, arr) => (
                  <ListRow
                    key={d.id}
                    title={d.title}
                    subtitle={d.description}
                    meta={[kindLabel(d.kind), linkHost(d.url)].filter(Boolean).join(', ')}
                    chevron
                    first={i === 0}
                    last={i === arr.length - 1}
                    style={{ marginHorizontal: Layout.cardGutter }}
                    onPress={() => {
                      Linking.openURL(d.url).catch((e: unknown) => {
                        console.warn('[session] could not open', d.url, e);
                      });
                    }}
                  />
                ))}
              </View>
            ) : null}
          </View>
        ) : null}

        {current === 'qa' ? (
          <View style={{ padding: Spacing.md }}>
            <SessionQA
              key={session.id}
              sessionId={session.id}
              autoApprove={qaAutoApproveFor(session)}
              reveal={kb.reveal}
            />
          </View>
        ) : null}
        {current === 'poll' ? (
          <View style={{ padding: Spacing.md }}>
            <SessionPoll key={session.id} sessionId={session.id} />
          </View>
        ) : null}
        {current === 'chat' ? (
          <View style={{ padding: Spacing.md }}>
            {/* Keyed by session: a link from one session to another reuses this
                screen, and a half-typed message must not follow you there. */}
            <SessionChat
              key={session.id}
              sessionId={session.id}
              chatOn={chatEnabledFor(session)}
              reveal={kb.reveal}
            />
          </View>
        ) : null}
      </Screen>
      {calendar ? (
        <CalendarSheet
          visible={choosingCalendar}
          links={calendar}
          title={session.title}
          onClose={() => setChoosingCalendar(false)}
        />
      ) : null}
    </>
  );
}

type SessionTab = 'about' | 'qa' | 'poll' | 'chat';

/** The invisible part of a session tab's target; see `UnderlineTabs`. */
const TAB_SLOP = { top: 4, bottom: 4, left: 12, right: 12 };

/** `?section=qa` from a link (Home's "Ask a question", the preview tour) or About. */
function asTab(value: string | undefined): SessionTab {
  return value === 'qa' || value === 'poll' || value === 'chat' ? value : 'about';
}

/** A clock or pin glyph beside one line of session facts. */
function MetaLine({ icon, children }: { icon: IconName; children: string }) {
  const colors = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Icon name={icon} size={18} weight="regular" color={colors.textTertiary} />
      <Text variant="callout" style={{ flex: 1 }}>
        {children}
      </Text>
    </View>
  );
}

/**
 * About / Q&A / Poll: 15pt labels with a 2pt accent underline under the
 * selected one and a hairline under the row. A `tablist`, so a screen reader
 * says "Q&A, tab, 2 of 3".
 */
function UnderlineTabs({
  tabs,
  value,
  onChange,
}: {
  tabs: { key: SessionTab; label: string; count?: number }[];
  value: SessionTab;
  onChange: (next: SessionTab) => void;
}) {
  const colors = useTheme();
  return (
    <View
      accessibilityRole="tablist"
      style={{
        flexDirection: 'row',
        gap: 24,
        marginHorizontal: Layout.titleGutter,
        marginTop: 22,
        borderBottomWidth: HAIRLINE,
        borderBottomColor: colors.hairline,
      }}>
      {tabs.map((t) => {
        const selected = t.key === value;
        return (
          <Pressable
            key={t.key}
            onPress={() => onChange(t.key)}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={
              t.count ? `${t.label}, ${t.count} ${t.count === 1 ? 'question' : 'questions'}` : t.label
            }
            // Drawn 36 high and as wide as the label ("Poll" is 26pt). The
            // slop takes every tab to 44 by at least 44: 4 above and below,
            // and half of the 24pt gap on each side, so neighbours never
            // overlap.
            hitSlop={TAB_SLOP}
            style={{
              ...webSlop({}, TAB_SLOP),
              minHeight: HIT_TARGET - 8,
              justifyContent: 'flex-end',
              paddingBottom: 10,
              borderBottomWidth: 2,
              borderBottomColor: selected ? colors.accent : 'transparent',
              marginBottom: -HAIRLINE,
            }}>
            <Text
              variant="callout"
              style={{
                fontWeight: selected ? '600' : '500',
                color: selected ? colors.text : colors.textSecondary,
              }}>
              {t.label}
              {t.count ? <Text variant="callout" tone="tertiary">{` ${t.count}`}</Text> : null}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * A speaker as a card row: avatar, name, title and company, and a chevron to
 * their profile. Names cached on the session with no speaker document behind
 * them are shown without the link.
 */
function SpeakerRow({ speaker }: { speaker: Speaker }) {
  const colors = useTheme();
  const router = useRouter();
  const line = [speaker.title, speaker.company].filter(Boolean).join(', ');
  const body = (pressed: boolean) => (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 12,
        borderRadius: Radius.lg,
        borderWidth: HAIRLINE,
        borderColor: colors.hairline,
        backgroundColor: pressed ? colors.surfacePressed : colors.surface,
      }}>
      <Avatar name={speaker.name} photoURL={speaker.photoURL} seed={speaker.id} company={speaker.company} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="heading" style={{ fontSize: 15, lineHeight: 20 }}>
          {speaker.name}
        </Text>
        {line ? (
          <Text variant="subhead" tone="secondary">
            {line}
          </Text>
        ) : null}
      </View>
      {speaker.id ? <Chevron /> : null}
    </View>
  );
  if (!speaker.id) return body(false);
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/people/speaker/[id]', params: { id: speaker.id } })}
      accessibilityRole="button"
      accessibilityLabel={line ? `${speaker.name}, ${line}` : speaker.name}>
      {({ pressed }) => body(pressed)}
    </Pressable>
  );
}

/**
 * Share, in the session header as the design has it: the system share sheet
 * with the title, the day and time in the event's zone, the room and a link to
 * the session on the website. Cancelling the sheet is not an error.
 */
function ShareButton({ session, agendaPublic }: { session: Session; agendaPublic: boolean }) {
  const colors = useTheme();
  const onPress = () => {
    const content = sessionShareContent(
      {
        id: session.id,
        title: session.title,
        day: session.day,
        startsAtLocal: session.startsAtLocal,
        endsAtLocal: session.endsAtLocal,
        timeZone: session.timeZone,
        roomName: session.roomName,
        startsAtMs: session.startsAt?.toMillis?.() ?? null,
      },
      SITE_ORIGIN,
      // The website has no demo sessions to link to (T522).
      agendaPublic && !isDemoConference(),
    );
    void Share.share({ title: content.title, message: content.message }).catch(() => undefined);
  };
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Share"
      style={({ pressed }) => ({
        minWidth: HIT_TARGET,
        minHeight: HIT_TARGET,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.5 : 1,
      })}>
      <Icon name="square.and.arrow.up" size={22} color={colors.tint} />
    </Pressable>
  );
}
