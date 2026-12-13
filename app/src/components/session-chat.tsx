import { useRef, useState } from 'react';
import { Keyboard, Pressable, TextInput, View } from 'react-native';
import { CHAT_MAX_LENGTH, WORD_FILTER_MESSAGE, findBlockedWord, type ChatBadge } from '@kgc/shared';

import { Avatar } from '@/components/avatar';
import { DataErrorBanner } from '@/components/data-error';
import { Text } from '@/components/text';
import { HAIRLINE, HIT_TARGET, Radius, Spacing } from '@/constants/theme';
import type { useKeyboardScroll } from '@/hooks/use-keyboard-scroll';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { useCommunityAuthors } from '@/lib/data/community-authors';
import {
  useChatAuthorEntries,
  useChatMessages,
  useMyChatMute,
  useSendChatMessage,
  type ChatMessage,
} from '@/lib/data/session-chat';
import { notePoints } from '@/lib/engagement/points-events';

/**
 * Session chat (T555): the live text chat beside a session, as Whova has it
 * next to Q&A and polls. Newest first under the box, so the box and the
 * newest line are both on screen when the keyboard is up, inside the same
 * scroll view and keyboard handling as Q&A (T539).
 *
 * Realtime from one listener. A message an organizer hides drops out of the
 * listener's query on every phone at once.
 */
export function SessionChat({
  sessionId,
  chatOn,
  reveal,
}: {
  sessionId: string;
  chatOn: boolean;
  /** The session screen's `useKeyboardScroll().reveal`: keeps the box and Send above the keys. */
  reveal?: ReturnType<typeof useKeyboardScroll>['reveal'];
}) {
  const colors = useTheme();
  const composer = useRef<View>(null);
  const { isDemo } = useAuth();
  const { messages, error, loading, retry } = useChatMessages(sessionId);
  const muted = useMyChatMute(sessionId);
  const send = useSendChatMessage(sessionId);
  const byline = useCommunityAuthors();
  const unknown = (messages ?? []).map((m) => m.authorId).filter((uid) => !byline(uid));
  const extra = useChatAuthorEntries(unknown);
  const authorOf = (uid: string) => {
    const known = byline(uid);
    if (known) return known;
    const p = extra.get(uid);
    return p
      ? { uid, name: p.name, title: p.title, company: p.company, photoURL: p.photoURL, interests: p.interests, isMe: false }
      : undefined;
  };
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const closedReason = !chatOn
    ? 'The organizers have turned chat off for this session.'
    : muted
      ? 'You cannot post in this chat. The organizers have muted you.'
      : isDemo
        ? 'The demo account can read the chat but not post.'
        : null;

  async function submit() {
    const body = draft.trim();
    if (!body || busy) return;
    if (findBlockedWord(body)) {
      setNotice(WORD_FILTER_MESSAGE);
      return;
    }
    setBusy(true);
    setNotice(null);
    const result = await send(body);
    setBusy(false);
    if (result.ok) {
      setDraft('');
      notePoints('chatMessage');
    } else {
      setNotice(result.message);
    }
  }

  const left = CHAT_MAX_LENGTH - draft.length;

  return (
    <View style={{ gap: Spacing.sm }}>
      <Text
        variant="subhead"
        tone="secondary"
        accessibilityRole="header"
        style={{ fontWeight: '600', paddingHorizontal: 4 }}>
        Chat
      </Text>

      {closedReason ? (
        <Text variant="callout" tone="secondary" style={{ paddingHorizontal: 4 }} testID="chat-closed">
          {closedReason}
        </Text>
      ) : (
        <View
          ref={composer}
          collapsable={false}
          style={{ flexDirection: 'row', gap: Spacing.sm, alignItems: 'flex-end' }}>
          <TextInput
            value={draft}
            onChangeText={(t) => {
              setDraft(t);
              if (notice) setNotice(null);
            }}
            placeholder="Say something to the room"
            placeholderTextColor={colors.textTertiary}
            accessibilityLabel="Chat message"
            testID="chat-input"
            // The whole row, Send included, goes above the keys and their
            // suggestion bar, and again as a long message grows the box.
            onFocus={reveal?.(composer)}
            onContentSizeChange={() => {
              if (Keyboard.isVisible()) reveal?.(composer)();
            }}
            multiline
            maxLength={CHAT_MAX_LENGTH}
            style={{
              flex: 1,
              backgroundColor: colors.surface,
              borderWidth: HAIRLINE,
              borderColor: colors.border,
              borderRadius: Radius.button,
              paddingHorizontal: 14,
              paddingVertical: 11,
              minHeight: HIT_TARGET,
              maxHeight: 140,
              fontSize: 16,
              color: colors.text,
            }}
          />
          <Pressable
            onPress={submit}
            disabled={busy || !draft.trim()}
            accessibilityRole="button"
            accessibilityLabel="Send chat message"
            testID="chat-send"
            style={{
              justifyContent: 'center',
              alignItems: 'center',
              minWidth: HIT_TARGET,
              minHeight: HIT_TARGET,
              paddingHorizontal: Spacing.xs,
              opacity: draft.trim() && !busy ? 1 : 0.4,
            }}>
            <Text variant="heading" tone="tint">
              Send
            </Text>
          </Pressable>
        </View>
      )}

      {notice ? (
        <Text variant="caption" tone="danger" accessibilityLiveRegion="polite">
          {notice}
        </Text>
      ) : !closedReason && left <= 50 ? (
        <Text variant="caption" tone="tertiary">{`${left} characters left`}</Text>
      ) : null}

      {error ? <DataErrorBanner error={error} subject="the chat for this session" onRetry={retry} /> : null}

      {error || loading ? null : !messages?.length ? (
        <Text variant="subhead" tone="tertiary" style={{ paddingHorizontal: 4 }}>
          No messages yet. Say hello.
        </Text>
      ) : (
        <View
          style={{
            borderRadius: Radius.lg,
            borderWidth: HAIRLINE,
            borderColor: colors.hairline,
            overflow: 'hidden',
            backgroundColor: colors.surface,
          }}>
          {messages.map((m, i) => (
            <ChatRow
              key={m.id}
              message={m}
              author={authorOf(m.authorId)}
              last={i === messages.length - 1}
            />
          ))}
        </View>
      )}
    </View>
  );
}

function ChatRow({
  message,
  author,
  last,
}: {
  message: ChatMessage;
  author: ReturnType<ReturnType<typeof useCommunityAuthors>>;
  last: boolean;
}) {
  const colors = useTheme();
  const name = author?.name ?? 'Attendee';
  const when = message.pending || message.createdAtMs === null ? 'Sending…' : clock(message.createdAtMs);
  return (
    <View testID={`chat-row-${message.id}`}>
      <View
        style={{ flexDirection: 'row', gap: 10, paddingHorizontal: Spacing.md, paddingVertical: 12 }}
        accessible
        accessibilityLabel={[name, author?.isMe ? 'you' : null, badgeLabel(message.badge), when, message.body]
          .filter(Boolean)
          .join(', ')}>
        <Avatar
          name={name}
          photoURL={author?.photoURL}
          company={author?.company}
          seed={author?.uid ?? message.authorId}
          interests={author?.interests}
          size={32}
          self={author?.isMe}
        />
        <View style={{ flex: 1, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <Text variant="subhead" numberOfLines={1} style={{ fontWeight: '600', flexShrink: 1 }}>
              {name}
            </Text>
            {message.badge ? <Badge text={badgeLabel(message.badge)!} strong /> : null}
            {author?.isMe ? <Badge text="You" /> : null}
            <Text variant="caption" tone="tertiary">
              {when}
            </Text>
          </View>
          <Text variant="callout">{message.body}</Text>
        </View>
      </View>
      {last ? null : (
        <View style={{ height: HAIRLINE, backgroundColor: colors.hairline, marginLeft: Spacing.md + 42 }} />
      )}
    </View>
  );
}

function Badge({ text, strong }: { text: string; strong?: boolean }) {
  const colors = useTheme();
  return (
    <View
      style={{
        paddingHorizontal: 6,
        paddingVertical: 1,
        borderRadius: 6,
        backgroundColor: strong ? colors.accentSoft : colors.fill,
      }}>
      <Text variant="caption" tone={strong ? 'tint' : 'secondary'} style={{ fontWeight: '600' }}>
        {text}
      </Text>
    </View>
  );
}

function badgeLabel(badge: ChatBadge | undefined): string | undefined {
  return badge === 'organizer' ? 'Organizer' : badge === 'speaker' ? 'Speaker' : undefined;
}

/** "10:42 AM", in the phone's own zone: a chat line is read where you are. */
function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
