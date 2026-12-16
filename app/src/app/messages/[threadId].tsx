import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  TextInput,
  View,
} from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/avatar';
import { DataError } from '@/components/data-error';
import { Icon } from '@/components/icon';
import { EmptyState } from '@/components/empty-state';
import { PushedHeader } from '@/components/pushed-header';
import { SafetyMenu } from '@/components/safety-sheet';
import { Text } from '@/components/text';
import { HAIRLINE, HIT_TARGET, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { useAndroidKeyboardInset } from '@/hooks/use-android-keyboard-inset';
import { useKeyboardAvoidingOffset } from '@/hooks/use-keyboard-avoiding-offset';
import { useDirectory } from '@/lib/data/directory';
import { useDirectoryLookup } from '@/lib/data/directory-lookup';
import { useAppAccess } from '@/lib/data/app-access';
import {
  markThreadRead,
  sendDirectMessage,
  useMessages,
  useSampleMessages,
  useThreads,
} from '@/lib/data/messages';
import { isFixtureId } from '@/data/demo/ids';
import { FIXTURE_COMMUNITY_PEOPLE } from '@/data/demo/community';
import { useBlocked } from '@/lib/data/safety';
import { withDayStamps, type ThreadRow } from '@/lib/data/thread-stamps';
import { DELETED_USER_ID, DELETED_USER_NAME, WORD_FILTER_MESSAGE, findBlockedWord } from '@kgc/shared';

/**
 * The correspondent's uid, read out of the thread id.
 *
 * A thread id is the two uids sorted and joined with `_` — but the uids
 * themselves contain underscores (`demo_003`), so splitting on `_` and taking
 * whichever piece is not yours yields `"demo"`. That matched nobody in the
 * directory, which is why a thread opened from a link was headed "Attendee" and
 * offered to "Say hello to Attendee": not a race with the directory load, a
 * mis-parse that never resolved. Stripping your own uid off whichever end it
 * sits on leaves the other one whole, whatever it contains.
 *
 * Only needed when the screen was opened cold; every in-app route passes `to`.
 */
function otherFromThreadId(threadId?: string, uid?: string): string {
  if (!threadId || !uid) return '';
  if (threadId.startsWith(`${uid}_`)) return threadId.slice(uid.length + 1);
  if (threadId.endsWith(`_${uid}`)) return threadId.slice(0, -(uid.length + 1));
  return '';
}

/**
 * A conversation.
 *
 * The thread may not exist yet — arriving from someone's profile passes a
 * deterministic id for a conversation that has never been written. That is
 * deliberate: the thread is created by the first message, so opening a profile
 * and backing out leaves no empty conversations behind.
 */
export default function ThreadScreen() {
  const { threadId, to } = useLocalSearchParams<{ threadId: string; to?: string }>();
  const colors = useTheme();
  // Android draws edge-to-edge and never resizes for the keyboard.
  const keyboard = useAndroidKeyboardInset();
  // Measured, as in the post thread: a fixed 90 sat wrong on every phone (T574).
  const avoid = useKeyboardAvoidingOffset(keyboard.ref);
  const insets = useSafeAreaInsets();
  const { user, isDemo } = useAuth();
  const { people, error: peopleError, hidden: listHidden } = useDirectory();
  // With the attendee list switched off (T599), the other person is read by id.
  const lookup = useDirectoryLookup(listHidden);
  const { threads } = useThreads(user?.uid);
  // Derive the other participant from the id when it was not passed in.
  const other = to ?? otherFromThreadId(threadId, user?.uid);
  // A sample person (T503): the conversation is kept on this phone (T509) and
  // no listener opens on a thread id that holds a sample uid.
  const sample = isFixtureId(other);
  const live = useMessages(sample ? undefined : threadId);
  const sampleMessages = useSampleMessages(sample ? other : undefined);
  const messages = sample ? sampleMessages : live.messages;
  const error = sample ? null : live.error;
  const loading = sample ? false : live.loading;
  const retry = live.retry;
  const [draft, setDraft] = useState('');
  const listRef = useRef<FlatList<ThreadRow<(typeof messages)[number]>>>(null);

  // A caption over each day's first message, and over one that follows an
  // hour's quiet: "Today 8:12 AM". `now` is read per render, which a new
  // message or a reopened thread is enough to refresh.
  const rows = useMemo(
    () => withDayStamps(messages, (m) => m.sentAt?.toMillis?.() ?? null, Date.now()),
    [messages],
  );

  // `people` is `undefined` until the directory listener delivers, which on a
  // cold open of a link to this screen is a second or two. Titling the header
  // "Attendee" in the meantime states, wrongly and confidently, that the name
  // is unknown; an empty title says only that it has not arrived yet.
  // A refused directory read leaves `people` null forever, which held the header
  // title at the empty string permanently — a conversation with nobody. Falling
  // back to "Attendee" is at least a visible placeholder rather than a blank.
  // The other person deleted their account: the thread now lists the marker
  // instead of their uid (the thread id still carries the old one).
  const otherDeleted = Boolean(
    threads?.find((t) => t.id === threadId)?.participantIds?.includes(DELETED_USER_ID),
  );
  const person =
    people?.find((p) => p.uid === other) ??
    lookup(other) ??
    (sample ? FIXTURE_COMMUNITY_PEOPLE.find((p) => p.uid === other) : undefined);
  const role = otherDeleted ? '' : [person?.title, person?.company].filter(Boolean).join(', ');
  const name = otherDeleted
    ? DELETED_USER_NAME
    : person
    ? person.name
    : people
    ? 'Attendee'
    : peopleError
      ? 'Attendee'
      : '';

  useEffect(() => {
    if (messages.length) {
      setTimeout(() => listRef.current?.scrollToEnd({ animated: false }), 50);
    }
  }, [messages.length]);

  const uid = user?.uid;
  const unreadForMe = threads?.find((t) => t.id === threadId)?.unread?.[uid ?? ''] ?? 0;

  // Two organizer settings meet here: the event-wide messaging switch and the
  // read-only half of the access window. Either one closes the composer, and
  // neither closes the conversation — what people have already said to each
  // other stays theirs to read, which is what the rules do too.
  const { messagingEnabled, writesOpen } = useAppAccess();
  // A block in either direction closes the composer; the rules refuse the
  // write anyway, so a box that took the message would only lose it.
  const { blocked } = useBlocked();
  const isBlocked = Boolean(other && blocked.has(other));
  const canSend = sample ? Boolean(user) : messagingEnabled && writesOpen && !isBlocked && !isDemo;
  const [sendError, setSendError] = useState<string | null>(null);
  const [filterError, setFilterError] = useState<string | null>(null);

  // Reading the conversation is what clears the badge. Nothing called
  // `markThreadRead` before this, so the red count on the header icon survived
  // an attendee's first DM for the rest of the week. Guarded on a non-zero
  // count both to avoid a write on every render and because a thread reached
  // from a profile may not exist yet, where an update is a `not-found`.
  useEffect(() => {
    if (!uid || !threadId || unreadForMe === 0 || sample) return;
    void markThreadRead(threadId, uid);
  }, [threadId, uid, unreadForMe]);

  async function send() {
    if (!user || !draft.trim() || !other) return;
    const body = draft.trim();
    if (findBlockedWord(body)) {
      setFilterError(WORD_FILTER_MESSAGE);
      return;
    }
    setFilterError(null);
    setSendError(null);
    // Cleared optimistically — the message appears in the list from the local
    // mutation — but put back if the send fails, because silently destroying
    // what someone typed is worse than the failure itself.
    setDraft('');
    try {
      const result = await sendDirectMessage(user.uid, other, body);
      if (!result.ok) failed(body);
    } catch {
      failed(body);
    }
  }

  /** The rules or the network refused it: say so, and give the text back. */
  function failed(body: string) {
    setSendError('Message not sent. Try again.');
    restoreDraft(body);
  }

  /** Only if nothing new has been typed in the meantime. */
  function restoreDraft(body: string) {
    setDraft((current) => current || body);
  }

  return (
    <>
      {/* `backHref` is the inbox rather than wherever this was opened from: a
          thread reached by link has no history at all, and the inbox is the one
          screen that certainly lists it. */}
      <PushedHeader
        title={name}
        backTitle="Messages"
        backHref="/messages"
        headerTitle={() => (
          <ThreadTitle
            name={name}
            role={role}
            photoURL={person?.photoURL}
            company={person?.company}
            seed={otherDeleted ? undefined : other}
            interests={person?.interests}
          />
        )}
        headerRight={() =>
          threadId && other && !sample ? (
            <SafetyMenu
              target={{ type: 'message', threadId }}
              // The rules want the other participant named on a conversation
              // report as the thread lists them, which for a deleted account is
              // the marker, not the uid in the thread id. Blocking needs a person.
              authorId={otherDeleted ? DELETED_USER_ID : other}
              authorName={name || undefined}
              subject="this conversation"
              canBlock={!otherDeleted}
            />
          ) : null
        }
      />
      <View
        ref={keyboard.ref}
        onLayout={avoid.onLayout}
        style={{ flex: 1, backgroundColor: colors.background, paddingBottom: keyboard.inset }}>
        <KeyboardAvoidingView
          style={{ flex: 1, backgroundColor: colors.background }}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          keyboardVerticalOffset={avoid.offset}>
          <FlatList
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            ref={listRef}
            data={rows}
            keyExtractor={(row) => row.key}
            contentContainerStyle={{ flexGrow: 1, paddingHorizontal: Spacing.md, paddingVertical: 12, gap: 6 }}
            renderItem={({ item: row }) => {
              if (row.kind === 'stamp') {
                return (
                  <Text
                    variant="caption"
                    tone="tertiary"
                    accessibilityRole="header"
                    style={{ alignSelf: 'center', paddingVertical: 6 }}>
                    {row.label}
                  </Text>
                );
              }
              const item = row.message;
              const mine = item.senderId === user?.uid;
              return (
                <View
                  style={{
                    alignSelf: mine ? 'flex-end' : 'flex-start',
                    backgroundColor: mine ? colors.accent : colors.surface,
                    borderWidth: mine ? 0 : HAIRLINE,
                    borderColor: colors.hairline,
                    borderRadius: BUBBLE_RADIUS,
                    borderBottomLeftRadius: mine ? BUBBLE_RADIUS : BUBBLE_TAIL,
                    borderBottomRightRadius: mine ? BUBBLE_TAIL : BUBBLE_RADIUS,
                    paddingHorizontal: 14,
                    paddingVertical: 10,
                    maxWidth: BUBBLE_MAX,
                  }}>
                  <Text tone={mine ? 'onAccent' : 'primary'}>{item.body}</Text>
                </View>
              );
            }}
            ListEmptyComponent={
              // A thread reached from a profile genuinely has no messages, which is
              // why this screen's empty state is an invitation. Over a refused read
              // the same invitation appears above a conversation that already
              // exists, and the reply the other person is waiting for is written as
              // though it were the first thing ever said.
              error ? (
                <DataError error={error} subject="this conversation" onRetry={retry} />
              ) : loading ? null : (
                <EmptyState
                  icon="envelope"
                  title={`Say hello to ${name}`}
                />
              )
            }
          />

          {/*
            The composer, or one line saying why there is not one.
            `firestore.rules` refuses the send in both cases, so a box that
            accepted a message here would take somebody's words and lose them.
          */}
          {canSend && !otherDeleted && (filterError || sendError) ? (
            <Text
              variant="subhead"
              tone="danger"
              accessibilityLiveRegion="polite"
              style={{ paddingHorizontal: Spacing.md, paddingTop: Spacing.sm }}>
              {filterError ?? sendError}
            </Text>
          ) : null}
          {canSend && !otherDeleted ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'flex-end',
                gap: Spacing.sm,
                paddingHorizontal: 12,
                paddingTop: 8,
                // The keys cover the home indicator, so no inset while they are up.
                paddingBottom: 8 + (avoid.keyboardUp ? 0 : insets.bottom),
                borderTopWidth: HAIRLINE,
                borderTopColor: colors.hairline,
                backgroundColor: colors.background,
              }}>
              <TextInput
                value={draft}
                onChangeText={setDraft}
                placeholder="Message"
                placeholderTextColor={colors.textTertiary}
                accessibilityLabel="Write a message"
                multiline
                style={{
                  flex: 1,
                  minHeight: COMPOSER_HEIGHT,
                  maxHeight: 120,
                  backgroundColor: colors.surface,
                  borderWidth: HAIRLINE,
                  borderColor: colors.border,
                  borderRadius: COMPOSER_HEIGHT / 2,
                  paddingHorizontal: 16,
                  paddingTop: 9,
                  paddingBottom: 9,
                  fontSize: 16,
                  color: colors.text,
                }}
              />
              <Pressable
                disabled={!draft.trim()}
                onPress={send}
                accessibilityRole="button"
                accessibilityLabel="Send"
                accessibilityState={{ disabled: !draft.trim() }}
                hitSlop={(HIT_TARGET - COMPOSER_HEIGHT) / 2}
                style={{
                  width: COMPOSER_HEIGHT,
                  height: COMPOSER_HEIGHT,
                  borderRadius: COMPOSER_HEIGHT / 2,
                  justifyContent: 'center',
                  alignItems: 'center',
                  backgroundColor: colors.accent,
                  opacity: draft.trim() ? 1 : 0.4,
                }}>
                <Icon name="arrow.up" size={20} weight="semibold" color={colors.onAccent} />
              </Pressable>
            </View>
          ) : (
            <View
              style={{
                padding: Spacing.md,
                paddingBottom: Spacing.md + insets.bottom,
                borderTopWidth: HAIRLINE,
                borderTopColor: colors.hairline,
              }}>
              <Text variant="subhead" tone="secondary">
                {otherDeleted
                  ? 'This person deleted their account.'
                  : isDemo
                  ? "The demo account can't send messages."
                  : isBlocked
                  ? `You blocked ${name || 'this person'}. Unblock them from the menu above.`
                  : messagingEnabled
                  ? 'The event is over.'
                  : 'Messaging is off for this event.'}
              </Text>
            </View>
          )}
        </KeyboardAvoidingView>
      </View>
    </>
  );
}

/** Bubble corner radius, and the tighter corner on the sender's side. */
const BUBBLE_RADIUS = 20;
const BUBBLE_TAIL = 6;
/** Widest a bubble may grow, from the design. */
const BUBBLE_MAX = 272;
/** The round message field and send button. */
const COMPOSER_HEIGHT = 40;

/** The thread's title: the other person's avatar, name and role. */
function ThreadTitle({
  name,
  role,
  photoURL,
  company,
  seed,
  interests,
}: {
  name: string;
  role: string;
  photoURL?: string;
  company?: string;
  seed?: string;
  interests?: string[];
}) {
  return (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel={role ? `${name}, ${role}` : name}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 10, maxWidth: 260 }}>
      <Avatar
        name={name || ' '}
        photoURL={photoURL}
        company={company}
        size={36}
        seed={seed}
        interests={interests}
      />
      <View style={{ flexShrink: 1 }}>
        <Text variant="heading" numberOfLines={1}>
          {name}
        </Text>
        {role ? (
          <Text variant="caption" tone="secondary" numberOfLines={1} style={{ fontWeight: '400' }}>
            {role}
          </Text>
        ) : null}
      </View>
    </View>
  );
}
