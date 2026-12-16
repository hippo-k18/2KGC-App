import { useMemo, useRef, useState } from 'react';
import { Keyboard, Pressable, TextInput, View } from 'react-native';
import { WORD_FILTER_MESSAGE, findBlockedWord } from '@kgc/shared';

import { DataErrorBanner } from '@/components/data-error';
import { Icon } from '@/components/icon';
import { Text } from '@/components/text';
import { HAIRLINE, HIT_TARGET, Radius, Spacing } from '@/constants/theme';
import type { useKeyboardScroll } from '@/hooks/use-keyboard-scroll';
import { useTheme } from '@/hooks/use-theme';
import {
  ownPendingQuestions,
  rankQuestions,
  upvoteScore,
  useAskQuestion,
  useMyUpvotes,
  useQuestions,
  useToggleUpvote,
  useUpvoteCounts,
  type OwnPendingQuestion,
} from '@/lib/data/qa';

/**
 * Live Q&A on a session.
 *
 * Only approved and answered questions are listed — a new question is filed
 * `pending` and a moderator releases it, unless the session approves
 * questions automatically (T597), when it is filed `approved`. That is Whova's model and it is the
 * right one: the alternative is whatever someone types appearing on the screen
 * behind the speaker.
 *
 * The asker's own new question is the exception: it is kept on the device and
 * listed first, marked "Awaiting approval", until the moderated list carries
 * it. Nobody else sees it, and the rules are unchanged (see
 * `ownPendingQuestions`).
 *
 * The upvote numbers are counted from the `upvotes` subcollection rather than
 * read from the question's trigger-owned `upvoteCount`, which never moves. This
 * used to matter twice over: the number was wrong, and it was also the sort key,
 * so the board's ranking was inert. `rankQuestions` states what the ordering now
 * guarantees.
 */
export function SessionQA({
  sessionId,
  autoApprove = false,
  reveal,
}: {
  sessionId: string;
  /** The session's "Approve questions automatically" switch (T597). */
  autoApprove?: boolean;
  /** The session screen's `useKeyboardScroll().reveal`: keeps the box and Ask above the keys. */
  reveal?: ReturnType<typeof useKeyboardScroll>['reveal'];
}) {
  const colors = useTheme();
  const composer = useRef<View>(null);
  const { questions, loading, error, retry } = useQuestions(sessionId);
  const ask = useAskQuestion(sessionId, autoApprove);
  const toggle = useToggleUpvote(sessionId);
  // Ids come from the listener's own order, not from `ranked`. Ranking reorders
  // this array, and both hooks below key on the ids joined — so feeding them the
  // ranked order makes every re-rank look like a different set of questions and
  // re-runs the reads that produced the ranking.
  const ids = useMemo(() => (questions ?? []).map((q) => q.id), [questions]);
  const { counts, adjust } = useUpvoteCounts(sessionId, ids);
  const ranked = useMemo(() => rankQuestions(questions ?? [], counts), [questions, counts]);
  const { upvoted, mark } = useMyUpvotes(sessionId, ids);

  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [asked, setAsked] = useState<OwnPendingQuestion[]>([]);
  const awaiting = useMemo(() => ownPendingQuestions(questions, asked), [questions, asked]);

  async function submit() {
    const body = draft.trim();
    if (!body) return;
    if (findBlockedWord(body)) {
      setNotice(WORD_FILTER_MESSAGE);
      return;
    }
    setBusy(true);
    const result = await ask(body);
    setBusy(false);
    if (result.ok) {
      setDraft('');
      const id = result.id;
      if (result.state === 'approved') {
        // On the board already: the listener carries it, so nothing to hold.
        setNotice('Sent.');
      } else {
        if (id) setAsked((prev) => [...prev, { id, body, askedAtMs: Date.now() }]);
        // Say so plainly. A question held for moderation with no word reads as a
        // bug, and the attendee asks it again.
        setNotice('Sent. Others see it once it is approved.');
      }
    } else {
      setNotice('Could not send that. Check your connection.');
    }
  }

  async function vote(id: string, on: boolean) {
    mark(id, on);
    const result = await toggle(id, on);
    // The star flips first because that is the reader's own state and has to
    // feel instant; the number follows only once the write has actually landed,
    // so a refused upvote never leaves a total nobody else can see.
    if (!result.ok) mark(id, !on);
    else adjust(id, on ? 1 : -1);
  }

  return (
    <View style={{ gap: Spacing.sm }}>
      <Text
        variant="subhead"
        tone="secondary"
        accessibilityRole="header"
        style={{ fontWeight: '600', paddingHorizontal: 4 }}>
        Questions
      </Text>

      <View ref={composer} collapsable={false} style={{ flexDirection: 'row', gap: Spacing.sm }}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          onFocus={reveal?.(composer)}
          onContentSizeChange={() => {
            if (Keyboard.isVisible()) reveal?.(composer)();
          }}
          placeholder="Ask a question"
          placeholderTextColor={colors.textTertiary}
          accessibilityLabel="Ask a question"
          multiline
          maxLength={500}
          style={{
            flex: 1,
            backgroundColor: colors.surface,
            borderWidth: HAIRLINE,
            borderColor: colors.border,
            borderRadius: Radius.button,
            paddingHorizontal: 14,
            paddingVertical: 11,
            minHeight: HIT_TARGET,
            fontSize: 16,
            color: colors.text,
          }}
        />
        <Pressable
          onPress={submit}
          disabled={busy || !draft.trim()}
          accessibilityRole="button"
          accessibilityLabel="Send question"
          // "Ask" is three characters, so the drawn box is 29pt wide. A target
          // is 44 in both directions, not only the one the text happens to fill.
          style={{
            justifyContent: 'center',
            alignItems: 'center',
            minWidth: HIT_TARGET,
            paddingHorizontal: Spacing.xs,
            opacity: draft.trim() && !busy ? 1 : 0.4,
          }}>
          <Text variant="heading" tone="tint">
            Ask
          </Text>
        </Pressable>
      </View>

      {notice ? (
        <Text variant="caption" tone="secondary" accessibilityLiveRegion="polite">
          {notice}
        </Text>
      ) : null}

      {/* "No questions yet. Be the first." is exactly wrong over a refused read:
          the attendee asks a question the room has already asked, and the
          moderator gets it twice. */}
      {error ? (
        <DataErrorBanner error={error} subject="the questions for this session" onRetry={retry} />
      ) : null}

      {awaiting.length ? (
        <View
          style={{
            borderRadius: Radius.lg,
            borderWidth: HAIRLINE,
            borderColor: colors.hairline,
            overflow: 'hidden',
          }}>
          {awaiting.map((q, i) => (
            <View key={q.id} style={{ backgroundColor: colors.surface }}>
              <View style={{ gap: 4, padding: Spacing.md }}>
                <Text variant="callout">{q.body}</Text>
                <Text variant="caption" tone="secondary">
                  Awaiting approval
                </Text>
              </View>
              {i < awaiting.length - 1 ? (
                <View
                  style={{ height: HAIRLINE, backgroundColor: colors.hairline, marginLeft: Spacing.md }}
                />
              ) : null}
            </View>
          ))}
        </View>
      ) : null}

      {error || loading ? null : !questions?.length ? (
        awaiting.length ? null : (
          <Text variant="subhead" tone="tertiary" style={{ paddingHorizontal: 4 }}>
            No questions yet.
          </Text>
        )
      ) : (
        <View
          style={{
            borderRadius: Radius.lg,
            borderWidth: HAIRLINE,
            borderColor: colors.hairline,
            overflow: 'hidden',
          }}>
          {ranked.map((q, i) => {
            const mine = upvoted.has(q.id);
            // `undefined` until the count lands. Rendered as a dash, because a
            // zero under the star is a claim about the room.
            const votes = upvoteScore(q, counts);
            const total = votes === undefined ? '' : `, ${votes} total`;
            return (
              <View key={q.id} style={{ backgroundColor: colors.surface }}>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'flex-start',
                    gap: Spacing.md,
                    padding: Spacing.md,
                  }}>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text variant="callout">{q.body}</Text>
                    {q.answered ? (
                      <Text variant="caption" tone="tint">
                        Answered
                      </Text>
                    ) : null}
                  </View>

                  <Pressable
                    onPress={() => vote(q.id, !mine)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: mine }}
                    accessibilityLabel={
                      mine ? `Remove your upvote${total}` : `Upvote${total}`
                    }
                    // Drawn at the full target rather than drawn small and made
                    // up with `hitSlop`: the star and its count are 39pt tall
                    // between them, and `hitSlop` is dropped by
                    // react-native-web, so in a phone browser this was the one
                    // control on the screen under 44. A `minHeight` is true
                    // everywhere and needs no `webSlop` to go with it.
                    style={{
                      alignItems: 'center',
                      justifyContent: 'center',
                      minWidth: HIT_TARGET,
                      minHeight: HIT_TARGET,
                      gap: Spacing.xs,
                    }}>
                    <Icon
                      name={mine ? 'star.fill' : 'star'}
                      color={mine ? colors.tint : colors.textTertiary}
                    />
                    <Text variant="caption" tone={mine ? 'tint' : 'tertiary'}>
                      {votes ?? '—'}
                    </Text>
                  </Pressable>
                </View>
                {i < ranked.length - 1 ? (
                  <View
                    style={{
                      height: HAIRLINE,
                      backgroundColor: colors.hairline,
                      marginLeft: Spacing.md,
                    }}
                  />
                ) : null}
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}
