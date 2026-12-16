import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { Modal, Platform, Pressable, ScrollView, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  TOPIC_DESCRIPTION_MAX,
  TOPIC_TITLE_MAX,
  WORD_FILTER_MESSAGE,
  findBlockedWord,
  normaliseTopicTitle,
  resolveTopicChoice,
  suggestTopics,
  topicKey,
  topicTitleProblem,
  type TopicRecord,
} from '@kgc/shared';

import { webSlop } from '@/components/a11y';
import { DismissKeyboard } from '@/components/dismiss-keyboard';
import { Icon } from '@/components/icon';
import { Text } from '@/components/text';
import { HAIRLINE, HIT_TARGET, Radius, Spacing } from '@/constants/theme';
import { useAndroidKeyboardInset } from '@/hooks/use-android-keyboard-inset';
import { useKeyboardScroll } from '@/hooks/use-keyboard-scroll';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { createPost, createTopic, topicWriteProblem, type PostTopic } from '@/lib/data/community';
import { notePoints } from '@/lib/engagement/points-events';

/** The composer's Cancel and Post, drawn at 22pt. */
const SHEET_ACTION_SLOP = { top: 12, bottom: 12, left: 12, right: 12 };

interface Draft {
  topic: string;
  title: string;
  body: string;
}

const EMPTY: Draft = { topic: '', title: '', body: '' };

/**
 * The New post sheet and what happens when somebody taps Post (T541).
 *
 * The person types the topic. As they type, topics that already exist and
 * match are offered (case and spacing ignored, so "graphrag" is offered
 * "GraphRAG"), and picking one fills the field. Text that matches no topic
 * creates one when the post goes. An empty field posts with no topic.
 *
 * The sheet closes as soon as the post is queued: the board shows it at once,
 * marked "Sending…". If the server refuses it, the sheet opens again with
 * what was typed and the reason.
 */
export function usePostComposer({
  topics,
  onFiled,
}: {
  topics: readonly TopicRecord[];
  /** The topic the post went to ('' for none), once the server has it. */
  onFiled?: (topicId: string) => void;
}): { open: (topicTitle?: string) => void; element: ReactNode } {
  const { user } = useAuth();
  const [visible, setVisible] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [problem, setProblem] = useState<string | null>(null);

  const open = useCallback((topicTitle?: string) => {
    setProblem(null);
    setDraft((d) => (topicTitle !== undefined ? { ...d, topic: topicTitle } : d));
    setVisible(true);
  }, []);

  const submit = () => {
    if (!user) return setProblem('Sign in again to post.');
    const title = draft.title.trim();
    const body = draft.body.trim();
    if (findBlockedWord(title) || findBlockedWord(body) || findBlockedWord(draft.topic)) {
      return setProblem(WORD_FILTER_MESSAGE);
    }
    const choice = resolveTopicChoice(draft.topic, topics);
    if (choice.kind === 'invalid') return setProblem(`Topic: ${choice.problem}`);
    const topic: PostTopic =
      choice.kind === 'none'
        ? { kind: 'none' }
        : choice.kind === 'existing'
          ? { kind: 'existing', topic: choice.topic }
          : { kind: 'new', id: choice.id, title: choice.title };
    const sent = draft;
    setProblem(null);
    setDraft(EMPTY);
    setVisible(false);
    const { done, topicId } = createPost({ authorId: user.uid, title, body }, topic);
    void done.then((result) => {
      if (result.ok) {
        notePoints('post');
        onFiled?.(topicId);
        return;
      }
      // Put back what was typed, unless a second draft was started meanwhile.
      setDraft((d) => (d === EMPTY ? sent : d));
      setProblem(topicWriteProblem(result));
      setVisible(true);
    });
  };

  return {
    open,
    element: (
      <PostComposerSheet
        visible={visible}
        onClose={() => setVisible(false)}
        draft={draft}
        onChange={setDraft}
        topics={topics}
        problem={problem}
        onSubmit={submit}
      />
    ),
  };
}

export function useField() {
  const colors = useTheme();
  return {
    backgroundColor: colors.surface,
    borderRadius: Radius.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 17,
    color: colors.text,
  };
}

/**
 * A page sheet with Cancel, a title and a right-hand action.
 *
 * The keyboard works as on every other form since T539
 * (`keyboard-scroll-core.ts`): nothing slides. The fields sit in one scroll
 * view that iOS insets by the keyboard natively, a focused field is scrolled
 * only as far as it takes to sit just above the keys (`kb.reveal`), dragging
 * the content pulls the keyboard down with the finger, and a tap on empty
 * space closes the keyboard and leaves the sheet where it is. A drag down on
 * the sheet closes it, as on any iOS sheet, except while something is on its
 * way (`busy`); closing is Cancel, which keeps the draft.
 */
export function Sheet({
  visible,
  onClose,
  cancelLabel = 'Cancel',
  heading,
  action,
  actionLabel,
  actionEnabled,
  onAction,
  busy = false,
  kb,
  onShow,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  /** The left-hand button; closing always keeps the draft. */
  cancelLabel?: string;
  heading: string;
  action: string;
  actionLabel: string;
  actionEnabled: boolean;
  onAction: () => void;
  busy?: boolean;
  kb: ReturnType<typeof useKeyboardScroll>;
  /** Runs once the sheet has finished sliding up. */
  onShow?: () => void;
  children: ReactNode;
}) {
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const keyboard = useAndroidKeyboardInset();
  const android = Platform.OS === 'android';
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      allowSwipeDismissal={!busy}
      onShow={onShow}
      onRequestClose={onClose}>
      {/*
        On iOS a page sheet starts below the status bar and the scroll view's
        native keyboard inset does the rest. On Android the sheet is full
        screen and edge-to-edge, so it pads by the status bar (T465), the
        navigation bar and the keyboard, which Android does not resize the
        window for. A Modal is its own window, so it carries its own
        DismissKeyboard for the background tap.
      */}
      <DismissKeyboard>
        <View
          ref={keyboard.ref}
          style={{
            flex: 1,
            backgroundColor: colors.background,
            paddingTop: android ? insets.top : 0,
            paddingBottom: android ? Math.max(keyboard.inset, insets.bottom) : 0,
          }}>
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: Spacing.md,
              paddingBottom: 0,
            }}>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel={cancelLabel}
              hitSlop={12}
              testID="composer-cancel"
              style={{ justifyContent: 'center', ...webSlop({}, SHEET_ACTION_SLOP) }}>
              <Text tone="tint">{cancelLabel}</Text>
            </Pressable>
            <Text variant="heading">{heading}</Text>
            <Pressable
              disabled={!actionEnabled}
              onPress={onAction}
              accessibilityRole="button"
              accessibilityLabel={actionLabel}
              accessibilityState={{ disabled: !actionEnabled }}
              hitSlop={12}
              testID="composer-action"
              style={{ justifyContent: 'center', ...webSlop({}, SHEET_ACTION_SLOP) }}>
              <Text tone="tint" style={{ opacity: actionEnabled ? 1 : 0.4, fontWeight: '600' }}>
                {action}
              </Text>
            </Pressable>
          </View>
          <ScrollView
            ref={kb.ref}
            {...kb.scrollProps}
            style={{ flex: 1 }}
            contentContainerStyle={{ padding: Spacing.md, gap: Spacing.md, paddingBottom: Spacing.xxl }}>
            {children}
          </ScrollView>
        </View>
      </DismissKeyboard>
    </Modal>
  );
}

function PostComposerSheet({
  visible,
  onClose,
  draft,
  onChange,
  topics,
  problem,
  onSubmit,
}: {
  visible: boolean;
  onClose: () => void;
  draft: Draft;
  onChange: (next: Draft) => void;
  topics: readonly TopicRecord[];
  problem: string | null;
  onSubmit: () => void;
}) {
  const colors = useTheme();
  const field = useField();
  const kb = useKeyboardScroll();
  const topicInput = useRef<TextInput>(null);
  const titleInput = useRef<TextInput>(null);
  const bodyInput = useRef<TextInput>(null);
  const [topicFocused, setTopicFocused] = useState(false);
  const ready = !!draft.title.trim() && !!draft.body.trim();
  const choice = useMemo(() => resolveTopicChoice(draft.topic, topics), [draft.topic, topics]);
  const suggestions = useMemo(() => {
    const list = suggestTopics(topics, draft.topic);
    // Nothing to offer once the field already names the one topic it matches.
    return choice.kind === 'existing' && list.length === 1 && list[0].id === choice.topic.id ? [] : list;
  }, [topics, draft.topic, choice]);

  const hint =
    choice.kind === 'none'
      ? 'Optional. Leave it empty to post without a topic.'
      : choice.kind === 'existing'
        ? `Posting in ${choice.topic.title}`
        : choice.kind === 'new'
          ? `New topic: ${choice.title}`
          : choice.problem;

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      heading="New post"
      action="Post"
      actionLabel="Post"
      actionEnabled={ready}
      onAction={onSubmit}
      kb={kb}>
      <>
        <View style={{ gap: 6 }}>
          <TextInput
            ref={topicInput}
            value={draft.topic}
            onChangeText={(topic) => onChange({ ...draft, topic })}
            onFocus={() => {
              setTopicFocused(true);
              kb.reveal(topicInput)();
            }}
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => titleInput.current?.focus()}
            onBlur={() => setTopicFocused(false)}
            placeholder="Topic"
            placeholderTextColor={colors.textTertiary}
            style={field}
            accessibilityLabel="Topic"
            accessibilityHint="Type a topic, pick one that exists, or leave it empty"
            autoCapitalize="sentences"
            autoCorrect={false}
            maxLength={TOPIC_TITLE_MAX}
            testID="composer-topic"
          />
          <Text
            variant="caption"
            tone={choice.kind === 'invalid' ? 'danger' : 'tertiary'}
            style={{ paddingHorizontal: 4 }}
            testID="composer-topic-hint">
            {hint}
          </Text>
          {suggestions.length && (topicFocused || choice.kind !== 'existing') ? (
            <View
              style={{
                backgroundColor: colors.surface,
                borderRadius: Radius.md,
                borderWidth: HAIRLINE,
                borderColor: colors.hairline,
                overflow: 'hidden',
              }}
              testID="composer-topic-suggestions">
              {suggestions.map((t, i) => (
                <Pressable
                  key={t.id}
                  onPress={() => onChange({ ...draft, topic: t.title })}
                  accessibilityRole="button"
                  accessibilityLabel={`Use topic ${t.title}`}
                  style={({ pressed }) => ({
                    minHeight: HIT_TARGET,
                    paddingHorizontal: 14,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                    borderTopWidth: i ? HAIRLINE : 0,
                    borderTopColor: colors.hairline,
                    backgroundColor: pressed ? colors.surfacePressed : 'transparent',
                  })}>
                  <Text tone="teal" style={{ flex: 1 }} numberOfLines={1}>
                    {t.title}
                  </Text>
                  <Text variant="caption" tone="tertiary">
                    {t.postCount === 1 ? '1 post' : `${t.postCount} posts`}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>
        <TextInput
          ref={titleInput}
          value={draft.title}
          onChangeText={(title) => onChange({ ...draft, title })}
          onFocus={kb.reveal(titleInput)}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => bodyInput.current?.focus()}
          placeholder="Title"
          placeholderTextColor={colors.textTertiary}
          style={field}
          accessibilityLabel="Post title"
          maxLength={120}
          testID="composer-title"
        />
        <TextInput
          ref={bodyInput}
          value={draft.body}
          onChangeText={(body) => onChange({ ...draft, body })}
          onFocus={kb.reveal(bodyInput)}
          placeholder="Say a bit more…"
          placeholderTextColor={colors.textTertiary}
          // Capped, so a long post scrolls inside the box instead of growing
          // it off the bottom of the sheet.
          style={[field, { minHeight: 140, maxHeight: 240, textAlignVertical: 'top' }]}
          multiline
          accessibilityLabel="Post body"
          maxLength={2000}
          testID="composer-body"
        />
        {problem ? (
          <Text variant="subhead" tone="danger" accessibilityLiveRegion="polite">
            {problem}
          </Text>
        ) : null}
      </>
    </Sheet>
  );
}

/**
 * The New topic sheet (T541): a name, 3 to 60 characters, and an optional
 * line about it. A name that is already a topic says so and offers to open it
 * rather than making a second one.
 */
export function useTopicComposer({
  topics,
  onCreated,
}: {
  topics: readonly TopicRecord[];
  /** The new topic's id, or an existing one the person chose to open. */
  onCreated: (id: string) => void;
}): { open: () => void; element: ReactNode } {
  const { user } = useAuth();
  const colors = useTheme();
  const field = useField();
  const kb = useKeyboardScroll();
  const titleInput = useRef<TextInput>(null);
  const descriptionInput = useRef<TextInput>(null);
  const [visible, setVisible] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const name = normaliseTopicTitle(title);
  // Only a real topic counts: a sample one of the same name has no document,
  // and creating the real one is what makes it visible to everyone (T584).
  const existing = useMemo(
    () => (name ? topics.find((t) => !t.sample && topicKey(t.title) === topicKey(name)) : undefined),
    [topics, name],
  );
  const invalid = name ? topicTitleProblem(name) : null;
  const ready = !!name && !invalid && !busy;

  const submit = async () => {
    if (!user) return setProblem('Sign in again to start a topic.');
    if (existing) {
      setVisible(false);
      onCreated(existing.id);
      return;
    }
    if (findBlockedWord(name) || findBlockedWord(description)) return setProblem(WORD_FILTER_MESSAGE);
    setBusy(true);
    try {
      const r = await createTopic({ uid: user.uid, title: name, description });
      if (r.problem !== null) return setProblem(r.problem);
      setTitle('');
      setDescription('');
      setProblem(null);
      setVisible(false);
      onCreated(r.id);
    } finally {
      setBusy(false);
    }
  };

  return {
    open: () => {
      setProblem(null);
      setVisible(true);
    },
    element: (
      <Sheet
        visible={visible}
        onClose={() => setVisible(false)}
        heading="New topic"
        action={existing ? 'Open' : busy ? 'Creating…' : 'Create'}
        actionLabel={existing ? `Open ${existing.title}` : 'Create topic'}
        actionEnabled={ready}
        onAction={() => void submit()}
        busy={busy}
        kb={kb}
        // Focus once the sheet is up, not while it slides: two animations at once (T574).
        onShow={() => titleInput.current?.focus()}>
        <TextInput
          ref={titleInput}
          value={title}
          onChangeText={setTitle}
          onFocus={kb.reveal(titleInput)}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => descriptionInput.current?.focus()}
          placeholder="Topic name"
          placeholderTextColor={colors.textTertiary}
          style={field}
          accessibilityLabel="Topic name"
          maxLength={TOPIC_TITLE_MAX}
          testID="topic-title"
        />
        <TextInput
          ref={descriptionInput}
          value={description}
          onChangeText={setDescription}
          onFocus={kb.reveal(descriptionInput)}
          placeholder="What is it for? (optional)"
          placeholderTextColor={colors.textTertiary}
          style={[field, { minHeight: 80, textAlignVertical: 'top' }]}
          multiline
          accessibilityLabel="Topic description"
          maxLength={TOPIC_DESCRIPTION_MAX}
          testID="topic-description"
        />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 4 }}>
          {existing ? <Icon name="info.circle" size={14} color={colors.textTertiary} /> : null}
          <Text
            variant="caption"
            tone={invalid ? 'danger' : 'tertiary'}
            style={{ flex: 1 }}
            testID="topic-hint">
            {existing
              ? `${existing.title} is already a topic.`
              : invalid
                ? invalid
                : `${name.length}/${TOPIC_TITLE_MAX}. Everyone sees it as soon as you create it.`}
          </Text>
        </View>
        {problem ? (
          <Text variant="subhead" tone="danger" accessibilityLiveRegion="polite">
            {problem}
          </Text>
        ) : null}
      </Sheet>
    ),
  };
}
