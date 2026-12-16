import { useMemo, useState } from 'react';
import { FlatList, Pressable, View } from 'react-native';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { differenceInCalendarDays, format } from 'date-fns';

import type { Timestamp } from '@kgc/shared';

import { DECORATIVE, webSlop } from '@/components/a11y';
import { Avatar } from '@/components/avatar';
import { DataError, DataErrorBanner } from '@/components/data-error';
import { EmptyState } from '@/components/empty-state';
import { Icon } from '@/components/icon';
import { groupEdge } from '@/components/list-row';
import { PushedHeader } from '@/components/pushed-header';
import { SkeletonBlock, SkeletonScreen } from '@/components/skeleton';
import { Text } from '@/components/text';
import { useEventSettings } from '@/lib/data/event-settings';
import { AVATAR_SIZE, HAIRLINE, HIT_TARGET, Layout, Radius, Spacing } from '@/constants/theme';
import { usePullToRefresh } from '@/hooks/use-pull-to-refresh';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { useAppAccess } from '@/lib/data/app-access';
import { useDirectory } from '@/lib/data/directory';
import { useDirectoryLookup } from '@/lib/data/directory-lookup';
import { otherParticipant, totalUnread, useThreads, type Thread } from '@/lib/data/messages';
import { useSampleLocal } from '@/lib/data/sample-local';
import { sampleConversations } from '@/lib/data/sample-local-core';
import { FIXTURE_COMMUNITY_PEOPLE } from '@/data/demo/community';
import { EVENT_ID, threadIdFor, threadPreview } from '@kgc/shared';
import { Timestamp as FirestoreTimestamp } from 'firebase/firestore';
import { useBlocked } from '@/lib/data/safety';
import { DELETED_USER_ID, DELETED_USER_NAME } from '@kgc/shared';

/** Whova's inbox avatar is larger than a settings row's. */
const INBOX_AVATAR = AVATAR_SIZE + Spacing.sm; // 52
/** Unread pill on the avatar. A fixed circle, so its digits do not scale freely. */
const BADGE_HEIGHT = 20;
/** Gap between the avatar and the text column. */
const GUTTER = Spacing.md - Spacing.xs; // 12

/**
 * The tab the inbox was opened from, named by the `from` param each tab passes.
 *
 * The inbox is outside the tab bar, so backing out of it pops the *root* stack
 * and lands on whichever tab opened it. It cannot work that out for itself: the
 * root stack's previous entry is the group `(tabs)`, and the header was
 * labelling its own back button "(tabs), back" because of it. Only the caller
 * knows, so the four screens with a Messages action say so.
 *
 * A cold open of `/messages` has no `from` and falls back to People, which is
 * where the inbox's own "New message" action goes.
 */
const TABS = {
  home: { title: 'Home', href: '/home' },
  agenda: { title: 'Agenda', href: '/agenda' },
  people: { title: 'People', href: '/people' },
  community: { title: 'Community', href: '/community' },
  me: { title: 'Me', href: '/me' },
} as const satisfies Record<string, { title: string; href: Href }>;

/**
 * The inbox.
 *
 * Whova's row, closely: avatar on the left with the unread count pinned to it,
 * the correspondent's name, the event the conversation came through, a preview
 * of the last message, and the date on the right. The count sits on the avatar
 * rather than in a trailing slot because that is where the eye already is — you
 * scan an inbox down the left edge, and a badge on the right is found only after
 * you have read the name you were not looking for.
 *
 * ## What is deliberately not Whova here
 *
 * **The notification banner.** Whova opens this screen with a cream strip
 * offering to turn on push. This app has no push — `fcmTokens` and
 * `PushTokenDoc` are modelled and nothing writes to them, and push needs a
 * development build that Expo Go cannot receive (`AGENTS.md`, "Known gaps"). A
 * button that cannot do the thing it names is worse than no button, so the strip
 * stays in the layout and tells the truth instead: messages are only seen in the
 * app. It disappears for the rest of the session once dismissed.
 *
 * **The avatar is round, not square.** `Avatar` draws a circle and is a shared
 * component this screen does not own.
 */
export default function MessagesScreen() {
  const colors = useTheme();
  const router = useRouter();
  const { from } = useLocalSearchParams<{ from?: string }>();
  const { user } = useAuth();
  const { threads: allThreads, loading, error, retry } = useThreads(user?.uid);
  // Conversations with people I blocked are left out of the inbox. The rules
  // already stop either side writing in them.
  const { blocked } = useBlocked();
  // Conversations with sample people are on this phone only (T509), and are
  // listed with the real ones, newest first.
  const local = useSampleLocal();
  const threads = useMemo(() => {
    const real =
      allThreads && user
        ? allThreads.filter((t) => !blocked.has(otherParticipant(t, user.uid)))
        : allThreads;
    if (!user) return real;
    const sample: Thread[] = sampleConversations(local.state).map(({ to, last }) => ({
      id: threadIdFor(user.uid, to),
      eventId: EVENT_ID,
      participantIds: [user.uid, to].sort(),
      lastMessage: threadPreview(last.body),
      lastMessageAt: FirestoreTimestamp.fromMillis(last.at),
      lastSenderId: user.uid,
      unread: {},
    }) as unknown as Thread);
    if (!sample.length) return real;
    const ms = (t: Thread) => t.lastMessageAt?.toMillis?.() ?? 0;
    return [...(real ?? []), ...sample].sort((a, b) => ms(b) - ms(a));
  }, [allThreads, blocked, user, local.state]);
  const { messagingEnabled } = useAppAccess();
  const { people, error: peopleError, retry: retryPeople, hidden: listHidden } = useDirectory();
  // With the attendee list switched off (T599), names are read by id.
  const lookup = useDirectoryLookup(listHidden);
  const { refreshControl } = usePullToRefresh([retry, retryPeople]);
  // Session-scoped, not persisted: a preference this small is not worth a
  // storage round trip on launch, and the strip is one line of standing fact
  // rather than a nag.
  const [noticeDismissed, setNoticeDismissed] = useState(false);

  const unread = totalUnread(threads, user?.uid, blocked);
  const personFor = (uid: string) =>
    people?.find((p) => p.uid === uid) ?? lookup(uid) ?? FIXTURE_COMMUNITY_PEOPLE.find((p) => p.uid === uid);
  const nameFor = (uid: string) =>
    uid === DELETED_USER_ID ? DELETED_USER_NAME : (personFor(uid)?.name ?? 'Attendee');
  const origin = TABS[from as keyof typeof TABS] ?? TABS.people;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <PushedHeader
        // Whova puts the unread count in the title. Dropped when it is zero,
        // because "Messages (0)" is noise.
        title={unread ? `Messages (${unread})` : 'Messages'}
        backTitle={origin.title}
        backHref={origin.href}
        popsToBackTitle
        headerRight={() =>
          // No compose button when nobody may start a conversation. The route
          // is still reachable — an old notification, a back gesture — and what
          // is already here stays readable, which is why this screen is not
          // replaced outright.
          messagingEnabled ? (
            <Pressable
              onPress={() => router.push('/people')}
              accessibilityRole="button"
              accessibilityLabel="New message"
              accessibilityHint="Opens the attendee list to choose someone"
              hitSlop={Spacing.md}
              style={({ pressed }) => ({
                opacity: pressed ? 0.4 : 1,
                // 22pt glyph. Without this the browser target is the glyph.
                // All of the sideways slop goes left: this is the last control
                // on the bar, and padding on its right edge paints past the
                // viewport and gives the whole screen a sideways scroll.
                ...webSlop({}, { top: 11, bottom: 11, left: 22, right: 0 }),
              })}>
              <Icon name="square.and.pencil" size={22} color={colors.tint} />
            </Pressable>
          ) : null
        }
      />

      <FlatList
        data={threads ?? []}
        refreshControl={refreshControl}
        keyExtractor={(t) => t.id}
        contentContainerStyle={{ flexGrow: 1, paddingBottom: Spacing.xxl }}
        ListHeaderComponent={
          <View style={{ gap: 12, paddingBottom: 12 }}>
            <Text
              variant="title"
              accessibilityRole="header"
              style={{ paddingHorizontal: Layout.titleGutter, paddingTop: 6 }}>
              Messages
            </Text>
            {/* Names on these rows come from the directory, not from the thread,
                so a refused directory read titles every conversation "Attendee"
                — an inbox of identical strangers, with no hint that a lookup
                failed rather than that nobody filled in their name. */}
            {peopleError ? (
              <DataErrorBanner
                error={peopleError}
                subject="the names of the people you are talking to"
                onRetry={retryPeople}
              />
            ) : null}
            {!messagingEnabled ? (
              <MessagingOffNotice />
            ) : noticeDismissed ? null : (
              <DeliveryNotice onDismiss={() => setNoticeDismissed(true)} />
            )}
          </View>
        }
        renderItem={({ item, index }) => {
          const other = otherParticipant(item, user?.uid ?? '');
          return (
            <ThreadRow
              name={nameFor(other)}
              photoURL={personFor(other)?.photoURL}
              company={personFor(other)?.company}
              seed={other === DELETED_USER_ID ? undefined : other}
              interests={personFor(other)?.interests}
              preview={item.lastMessage}
              unread={item.unread?.[user?.uid ?? ''] ?? 0}
              at={item.lastMessageAt}
              first={index === 0}
              last={index === (threads?.length ?? 0) - 1}
              onPress={() =>
                router.push({
                  pathname: '/messages/[threadId]',
                  params: { threadId: item.id, to: other },
                })
              }
            />
          );
        }}
        ListEmptyComponent={
          // "No messages" over a refused read is the version of this bug an
          // attendee is least likely to question — an empty inbox is the normal
          // state of one — so it is also the one that hides longest.
          error ? (
            <DataError error={error} subject="your inbox" onRetry={retry} />
          ) : loading ? (
            // Was a blank body under the title until the first answer, which
            // read as broken on a slow connection (T480 round 4). Rows in the
            // shape of the inbox instead, and a line if it runs long.
            <View style={{ paddingHorizontal: Layout.cardGutter }}>
              <SkeletonScreen label="your conversations" slowNotice="Still loading. Check your connection.">
                {[0, 1, 2].map((i) => (
                  <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: GUTTER }}>
                    <SkeletonBlock width={INBOX_AVATAR} height={INBOX_AVATAR} radius={INBOX_AVATAR / 2} />
                    <View style={{ flex: 1, gap: Spacing.sm }}>
                      <SkeletonBlock width="45%" height={14} />
                      <SkeletonBlock width="75%" height={12} />
                    </View>
                  </View>
                ))}
              </SkeletonScreen>
            </View>
          ) : (
            <EmptyState
              icon="envelope"
              title="No messages"
              message={
                messagingEnabled
                  ? 'Find someone in Attendees and say hello.'
                  : 'Messaging is off for this event.'
              }
            />
          )
        }
      />
    </View>
  );
}

/**
 * The strip Whova uses to sell push, saying something this app can deliver.
 *
 * Dismissed with a labelled text button rather than Whova's grey ✕: `icon.tsx`
 * carries no close glyph, and adding one is not this screen's call — a 44pt
 * "Dismiss" is a better target than a 20pt ✕ anyway.
 */
function DeliveryNotice({ onDismiss }: { onDismiss: () => void }) {
  const colors = useTheme();

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: Spacing.sm,
        padding: Spacing.md,
        marginHorizontal: Layout.cardGutter,
        borderRadius: Radius.lg,
        backgroundColor: colors.banner,
      }}>
      <Icon
        name="exclamationmark.triangle"
        size={20}
        color={colors.onBanner}
        style={{ marginTop: 2 }}
      />
      <View style={{ flex: 1, gap: Spacing.xs }}>
        <Text variant="heading" style={{ color: colors.onBanner }}>
          No push notifications yet
        </Text>
        <Text variant="subhead" style={{ color: colors.onBanner }}>
          Check Messages between sessions.
        </Text>
        <Pressable
          onPress={onDismiss}
          accessibilityRole="button"
          accessibilityLabel="Dismiss this notice"
          hitSlop={Spacing.sm}
          style={({ pressed }) => ({
            alignSelf: 'flex-start',
            justifyContent: 'center',
            minHeight: HIT_TARGET,
            paddingRight: Spacing.sm,
            opacity: pressed ? 0.5 : 1,
          })}>
          <Text variant="heading" style={{ color: colors.onBanner }}>
            Dismiss
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * Messaging is off for the event.
 *
 * Not dismissible, and it replaces the delivery notice rather than sitting
 * beside it: there is one thing worth saying on this screen while the switch is
 * off, and a strip about push under a strip about messaging being off is two
 * caveats stacked on an inbox somebody can no longer write to.
 */
function MessagingOffNotice() {
  const colors = useTheme();

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: Spacing.sm,
        padding: Spacing.md,
        marginHorizontal: Layout.cardGutter,
        borderRadius: Radius.lg,
        backgroundColor: colors.banner,
      }}>
      <Icon name="envelope" size={20} color={colors.onBanner} style={{ marginTop: 2 }} />
      <View style={{ flex: 1, gap: Spacing.xs }}>
        <Text variant="heading" style={{ color: colors.onBanner }}>
          Messaging is off for this event.
        </Text>
      </View>
    </View>
  );
}

function ThreadRow({
  name,
  photoURL,
  company,
  seed,
  interests,
  preview,
  unread,
  at,
  onPress,
  first,
  last,
}: {
  name: string;
  photoURL?: string;
  company?: string;
  seed?: string;
  interests?: string[];
  preview?: string;
  unread: number;
  at?: Timestamp;
  onPress: () => void;
  first?: boolean;
  last?: boolean;
}) {
  const colors = useTheme();
  const { event } = useEventSettings();
  const when = formatThreadDate(at);
  const body = preview ?? 'No messages yet';

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={
        `${name}${unread ? `, ${unread} unread` : ''}, via ${event.name}` +
        `, ${body}${when ? `, ${when}` : ''}`
      }
      style={({ pressed }) => [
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
          gap: GUTTER,
          paddingHorizontal: Spacing.md,
          paddingVertical: GUTTER,
        }}>
        {/* The badge overhangs the avatar, so the wrapper must not clip it. */}
        <View>
          <Avatar
            name={name}
            photoURL={photoURL}
            company={company}
            size={INBOX_AVATAR}
            seed={seed}
            interests={interests}
          />
          {unread > 0 ? (
            <View
              style={{
                position: 'absolute',
                top: -Spacing.xs,
                right: -Spacing.xs,
                minWidth: BADGE_HEIGHT,
                height: BADGE_HEIGHT,
                paddingHorizontal: 5,
                borderRadius: Radius.pill,
                backgroundColor: colors.dangerFill,
                alignItems: 'center',
                justifyContent: 'center',
              }}
              {...DECORATIVE}>
              <Text
                variant="label"
                tone="onAccent"
                // A fixed circle pinned to a fixed avatar: at the largest
                // accessibility sizes an unbounded "32" renders at ~39pt and
                // covers the face it annotates. The count is already spoken in
                // full by the row's label, which is the path someone using large
                // type is on.
                maxFontSizeMultiplier={1.2}
                style={{ fontSize: 12, lineHeight: 15 }}>
                {unread > 99 ? '99+' : unread}
              </Text>
            </View>
          ) : null}
        </View>

        <View style={{ flex: 1, gap: Spacing.xs }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm }}>
            <Text variant="heading" style={{ flex: 1 }} numberOfLines={1}>
              {name}
            </Text>
            {when ? (
              <Text variant="caption" tone="tertiary">
                {when}
              </Text>
            ) : null}
          </View>

          {/* Whova's "via <event>" line. Every conversation here is event-scoped,
              so it is uniformly true rather than a distinction between sources. */}
          <Text variant="caption" tone="tint" numberOfLines={1}>
            via {event.name}
          </Text>

          <Text
            variant="subhead"
            tone={unread > 0 ? 'primary' : 'secondary'}
            numberOfLines={2}
            style={{ fontWeight: unread > 0 ? '600' : '400' }}>
            {body}
          </Text>
        </View>
      </View>

      {!last ? (
        <View
          style={{
            height: HAIRLINE,
            backgroundColor: colors.hairline,
            marginLeft: Spacing.md + INBOX_AVATAR + GUTTER,
          }}
          {...DECORATIVE}
        />
      ) : null}
    </Pressable>
  );
}

/**
 * Whova's inbox date: a time today, a weekday within the week, a date after.
 *
 * `lastMessageAt` is a `serverTimestamp()` sentinel until the write lands, so it
 * is genuinely absent for a moment on the sender's own device — an empty string
 * rather than "Invalid Date" in the corner of the row that just sent.
 */
function formatThreadDate(at?: Timestamp): string {
  if (!at?.toDate) return '';
  const date = at.toDate();
  if (Number.isNaN(date.getTime())) return '';
  const age = differenceInCalendarDays(new Date(), date);
  if (age <= 0) return format(date, 'h:mm a');
  if (age < 7) return format(date, 'EEEE');
  return format(date, 'M/d/yy');
}
