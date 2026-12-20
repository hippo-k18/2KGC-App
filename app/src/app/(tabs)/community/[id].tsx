import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';

import {
  DELETED_USER_ID,
  WORD_FILTER_MESSAGE,
  findBlockedWord,
} from '@kgc/shared';

import { webSlop } from '@/components/a11y';
import { Avatar } from '@/components/avatar';
import { ReactionBar, ReactionPicker, WhoReactedSheet } from '@/components/community-reactions';
import { DataError, DataErrorBanner } from '@/components/data-error';
import { EmptyState } from '@/components/empty-state';
import { Icon } from '@/components/icon';
import { groupEdge } from '@/components/list-row';
import { PushedHeader } from '@/components/pushed-header';
import { SafetyMenu } from '@/components/safety-sheet';
import { SkeletonBlock, SkeletonScreen, SkeletonText } from '@/components/skeleton';
import { Text } from '@/components/text';
import { HAIRLINE, HIT_TARGET, Layout, Radius, Spacing } from '@/constants/theme';
import { useTabBarInset } from '@/hooks/use-tab-bar-inset';
import { useAndroidKeyboardInset } from '@/hooks/use-android-keyboard-inset';
import { useKeyboardAvoidingOffset } from '@/hooks/use-keyboard-avoiding-offset';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { useAppAccess } from '@/lib/data/app-access';
import { PostPhoto } from '@/components/post-photo';
import { CommunityByline } from '@/components/community-byline';
import { useCommunityAuthors } from '@/lib/data/community-authors';
import {
  addReply,
  deleteOwnPost,
  deleteOwnReply,
  editPost,
  topicOfPost,
  useCommunityTopics,
  toggleReaction,
  useCommunityPost,
  useReactions,
  useReplies,
  type ReactionTarget,
  type Reply,
} from '@/lib/data/community';
import {
  chipsWithQuickRow,
  myReactionIdentities,
  reactionsSentence,
  summariseReactions,
  type RawReaction,
  type ReactionSummary,
} from '@/lib/data/reaction-core';
import {
  buildThread,
  focusAfterReply,
  threadRows,
  toggleCollapsed,
  type ThreadNode,
} from '@/lib/data/thread-core';
import type { Author } from '@/lib/data/community-byline-core';
import { failureKind } from '@/lib/data/errors';
import { useBlocked } from '@/lib/data/safety';

import { relative } from './index';


/**
 * Slop around the thumb and Edit, which are drawn as bare text at 22pt.
 *
 * 11 each side rather than 8: `webSlop` has to take the browser target to 44
 * on its own, and 22 + 8 + 8 is 38.
 */
const REACTION_SLOP = { top: 11, bottom: 11, left: 11, right: 11 };

/** The round reply field and send button, as on a message thread. */
const COMPOSER_HEIGHT = 40;

/** How far each level of a threaded reply steps in. */
const THREAD_INDENT = 14;

/**
 * Asks before a delete that cannot be undone. `Alert` does nothing on web, so
 * the browser's own dialog asks there.
 */
function confirmDelete(title: string, message: string, onDelete: () => void) {
  if (Platform.OS === 'web') {
    if (window.confirm(`${title}\n${message}`)) onDelete();
    return;
  }
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: onDelete },
  ]);
}

function tellDeleteFailed(title: string) {
  const message = 'Check your connection.';
  if (Platform.OS === 'web') window.alert(`${title}\n${message}`);
  else Alert.alert(title, message);
}

/** A thread: the post, its replies, and a composer pinned to the keyboard. */
export default function PostScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useTheme();
  // Android draws edge-to-edge and never resizes for the keyboard.
  const keyboard = useAndroidKeyboardInset();
  // iOS: where the composer's parent starts, so the reply box sits on the keys.
  const avoid = useKeyboardAvoidingOffset(keyboard.ref);
  const tabBarInset = useTabBarInset();
  const { user, isDemo } = useAuth();
  const { writesOpen } = useAppAccess();
  /** Reacting and the Reply buttons: the rules refuse the demo login, so it gets neither. */
  const canReactLive = !!user && writesOpen && !isDemo;
  const inputRef = useRef<TextInput>(null);

  const [draft, setDraft] = useState('');
  /** The reply the composer is answering, or null for the post itself (T498). */
  const [replyingTo, setReplyingTo] = useState<{ id: string; name: string } | null>(null);
  /** The branch "Continue thread" opened, or null for the whole thread. */
  const [focus, setFocus] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  /*
   * The two sheets stay mounted and flip `visible`, so their content is kept
   * apart from the open flag and survives the closing animation.
   */
  const [pickerOpen, setPickerOpen] = useState(false);
  const [picker, setPicker] = useState<{ mine: Set<string>; pick: (emoji: string) => void }>({
    mine: new Set(),
    pick: () => {},
  });
  const [whoOpen, setWhoOpen] = useState(false);
  const [who, setWho] = useState<{ summary: ReactionSummary[]; emoji: string | null }>({
    summary: [],
    emoji: null,
  });
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editBody, setEditBody] = useState('');
  /** The word filter's refusal, shown above whichever box was refused. */
  const [filterError, setFilterError] = useState<string | null>(null);
  const { blocked } = useBlocked();

  // `useDocument` rather than a bare `onSnapshot`. The listener this replaces had
  // no error callback at all, which is the one omission that unmounts the whole
  // app: the SDK rethrows asynchronously, so a refused read of one post took the
  // tab bar with it. And with no error state, a denial left `post` null forever —
  // the screen below sat on a blank body under a back button, indefinitely, with
  // no way to tell that apart from a slow load.
  //
  // A sample topic (T503) comes from the bundle through the same hook and
  // never opens a listener. Reactions and replies on it stay on this phone
  // (T509, `sample-local.ts`); reports and blocks are not offered, because
  // they would write its invented id to Firestore.
  const {
    data: post,
    status: postStatus,
    error: postError,
    retry: retryPost,
    isSample,
  } = useCommunityPost(id);
  // Sample activity is stored on the phone, so neither the access window nor
  // the demo account's read-only server writes apply to it.
  const canReact = isSample ? !!user : canReactLive;
  const canReply = isSample ? !!user : writesOpen;

  const {
    replies: allReplies,
    loading: repliesLoading,
    error: repliesError,
    retry: retryReplies,
  } = useReplies(id);
  /*
   * Gone: deleted outright, deleted by its author (T611), or hidden. The rules
   * refuse everyone but the author a post that is not visible, and the same
   * refusal is what a stale pass gets. The replies tell the two apart: they
   * need the pass and not the post, so if they loaded, the pass is fine.
   */
  const refused = postStatus === 'error' && failureKind(postError) === 'denied';
  const missing =
    (postStatus === 'ready' && (!post || post.status === 'removed')) ||
    (refused && !repliesLoading && !repliesError);
  const undecided = refused && repliesLoading;
  // Replies from people I blocked are left out, count included.
  const replies = useMemo(
    () => allReplies.filter((r) => !blocked.has(r.authorId)),
    [allReplies, blocked],
  );
  /** A deleted account can still be reported, but there is nobody left to block. */
  const blockable = (authorId: string) => (authorId === DELETED_USER_ID ? undefined : authorId);
  /*
   * Names for the bylines, from the same projection the People list reads.
   *
   * Three people answering a question all arrived as the same anonymous voice,
   * and only your own reply carried a label. An attendee who has opted out of
   * the directory has no document here at all, which is the whole point of that
   * projection, so their reply stays unnamed rather than being named from some
   * other collection.
   */
  // One byline for everyone, mine included (T541): the same face, name,
  // role line and time on my post as on anybody's.
  const authorOf = useCommunityAuthors();
  const { byId: topicsById } = useCommunityTopics();
  const router = useRouter();
  /** The author's face, for the who-reacted sheet. Nothing for someone unlisted. */
  const face = (authorId: string | undefined, size: number) => {
    const a = authorOf(authorId);
    return a && a.uid !== DELETED_USER_ID ? (
      <Avatar
        name={a.name}
        photoURL={a.photoURL}
        company={a.company}
        seed={a.uid}
        interests={a.interests}
        size={size}
        self={a.isMe}
      />
    ) : null;
  };
  /*
   * Reactions are read as documents rather than counted (T498): one live
   * listener gives the counts per emoji, which are yours, and who reacted, so
   * the three cannot disagree. `post.reactionCount` stays trigger-owned.
   */
  const { reactions: postReactions } = useReactions(id ? { postId: id } : null);
  const postSummary = useMemo(
    () => summariseReactions(postReactions ?? [], user?.uid),
    [postReactions, user?.uid],
  );

  const roots = useMemo(() => buildThread(replies), [replies]);
  const rows = useMemo(() => threadRows(roots, { collapsed, focus }), [roots, collapsed, focus]);

  const nameFor = (uid: string) => authorOf(uid)?.name ?? 'Attendee';
  /** A name for the safety menu: never for a deleted account. */
  const listedName = (uid: string) => (uid === DELETED_USER_ID ? undefined : authorOf(uid)?.name);

  const react = async (target: ReactionTarget, raws: RawReaction[], emoji: string) => {
    if (!user || !canReact) return;
    await toggleReaction(target, user.uid, emoji, raws);
  };
  const openPicker = (target: ReactionTarget, raws: RawReaction[], summary: ReactionSummary[]) => {
    setPicker({
      mine: myReactionIdentities(summary),
      pick: (emoji) => void react(target, raws, emoji),
    });
    setPickerOpen(true);
  };
  const openWho = (summary: ReactionSummary[], emoji: string) => {
    setWho({ summary, emoji });
    setWhoOpen(true);
  };
  const startReply = (r: Reply) => {
    setReplyingTo({ id: r.id, name: nameFor(r.authorId) });
    inputRef.current?.focus();
  };

  // Above the early returns — see the note in `agenda/[id].tsx`.
  const header = <PushedHeader backTitle="Community" backHref="/community" />;

  if (postError && !missing && !undecided) {
    return (
      <>
        {header}
        <DataError error={postError} subject="this topic" onRetry={retryPost} />
      </>
    );
  }
  if (missing) {
    return (
      <>
        {header}
        <EmptyState icon="trash" title="Post removed" />
      </>
    );
  }
  if (!post || undecided) {
    // Post-shaped, not blank — see `agenda/[id].tsx`. The card and the replies
    // heading are drawn where they will be, so the thread does not shift under a
    // thumb that is already reaching for it.
    return (
      <>
        {header}
        <View style={{ flex: 1, backgroundColor: colors.background, padding: Spacing.md }}>
          <SkeletonScreen
            label="this topic"
            slowNotice="Still loading. Check your connection.">
            <View
              style={{
                backgroundColor: colors.surface,
                borderRadius: Radius.lg,
                borderWidth: HAIRLINE,
                borderColor: colors.hairline,
                padding: Spacing.md,
                gap: Spacing.sm,
              }}>
              <SkeletonBlock width="30%" height={12} />
              <SkeletonBlock width="85%" height={22} />
              <SkeletonText lines={3} />
            </View>
            <SkeletonBlock width="25%" height={12} />
            <SkeletonBlock height={64} radius={Radius.lg} />
          </SkeletonScreen>
        </View>
      </>
    );
  }

  const mine = post.authorId === user?.uid;
  // Mine, live and still writable. A post a moderator hid is not mine to
  // delete, and a sample post lives on this phone only.
  const canDelete = mine && !isSample && canReactLive && post.status !== 'hidden';
  const deletePost = () =>
    confirmDelete('Delete this post?', 'It goes for everyone, with its replies. You cannot undo this.', async () => {
      setDeleting(true);
      const r = await deleteOwnPost(post.id);
      setDeleting(false);
      if (!r.ok) tellDeleteFailed('Could not delete the post');
      else if (router.canGoBack()) router.back();
      else router.replace('/community');
    });
  const deleteReply = (replyId: string) =>
    confirmDelete('Delete this reply?', 'It goes for everyone. You cannot undo this.', async () => {
      const r = await deleteOwnReply(post.id, replyId);
      if (!r.ok) tellDeleteFailed('Could not delete the reply');
      else setReplyingTo((to) => (to?.id === replyId ? null : to));
    });
  const topic = topicOfPost(post, topicsById);

  if (blocked.has(post.authorId)) {
    return (
      <>
        {header}
        <EmptyState
          icon="person.slash"
          title="You blocked this person"
          message="Unblock them from their profile."
        />
      </>
    );
  }

  return (
    <>
      {header}
      <View
        ref={keyboard.ref}
        onLayout={avoid.onLayout}
        style={{ flex: 1, backgroundColor: colors.background, paddingBottom: keyboard.inset }}>
        <KeyboardAvoidingView
          style={{ flex: 1, backgroundColor: colors.background }}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          keyboardVerticalOffset={avoid.offset}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{
              paddingHorizontal: Layout.cardGutter,
              paddingTop: Spacing.sm,
              paddingBottom: Spacing.lg,
            }}>
            <View
              style={{
                backgroundColor: colors.surface,
                borderRadius: Radius.lg,
                borderWidth: HAIRLINE,
                borderColor: colors.hairline,
                padding: Spacing.md,
                gap: Spacing.sm,
              }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.sm }}>
                {topic ? (
                  <Pressable
                    onPress={() => router.push({ pathname: '/community/topic/[id]', params: { id: topic.id } })}
                    accessibilityRole="link"
                    accessibilityLabel={`Topic ${topic.title}`}
                    hitSlop={REACTION_SLOP}
                    style={{ flexShrink: 1 }}>
                    <Text variant="label" tone="teal" numberOfLines={1}>
                      {topic.title}
                    </Text>
                  </Pressable>
                ) : null}
                {isSample ? (
                  <Text variant="label" tone="tertiary" testID="sample-tag">
                    Sample
                  </Text>
                ) : null}
              </View>

              {editing ? (
                <>
                  <TextInput
                    value={editTitle}
                    onChangeText={setEditTitle}
                    style={{
                      fontSize: 20,
                      fontWeight: '600',
                      color: colors.text,
                      borderWidth: HAIRLINE,
                      borderColor: colors.border,
                      borderRadius: Radius.button,
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                    }}
                    accessibilityLabel="Edit title"
                  />
                  <TextInput
                    value={editBody}
                    onChangeText={setEditBody}
                    multiline
                    style={{
                      fontSize: 16,
                      color: colors.text,
                      minHeight: 90,
                      textAlignVertical: 'top',
                      borderWidth: HAIRLINE,
                      borderColor: colors.border,
                      borderRadius: Radius.button,
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                    }}
                    accessibilityLabel="Edit body"
                  />
                  <View style={{ flexDirection: 'row', gap: Spacing.md }}>
                    <Pressable
                      onPress={() => setEditing(false)}
                      accessibilityRole="button"
                      style={{ minHeight: HIT_TARGET, justifyContent: 'center' }}>
                      <Text tone="secondary">Cancel</Text>
                    </Pressable>
                    <Pressable
                      onPress={async () => {
                        if (findBlockedWord(editTitle) || findBlockedWord(editBody)) {
                          setFilterError(WORD_FILTER_MESSAGE);
                          return;
                        }
                        setFilterError(null);
                        await editPost(post.id, { title: editTitle.trim(), body: editBody.trim() });
                        setEditing(false);
                      }}
                      accessibilityRole="button"
                      style={{ minHeight: HIT_TARGET, justifyContent: 'center' }}>
                      <Text tone="tint">Save</Text>
                    </Pressable>
                  </View>
                </>
              ) : (
                <>
                  <Text variant="title2" accessibilityRole="header">
                    {post.title}
                  </Text>
                  <CommunityByline
                    author={authorOf(post.authorId)}
                    time={relative(post.createdAt)}
                    testID="post-byline"
                  />
                  <Text variant="paragraph" tone="body">
                    {post.body}
                  </Text>
                  {post.imageUrl ? <PostPhoto url={post.imageUrl} /> : null}
                  {post.editedAt ? (
                    <Text variant="caption" tone="tertiary">
                      Edited
                    </Text>
                  ) : null}
                </>
              )}

              {!editing ? (
                <View accessibilityLabel={reactionsSentence(postSummary) || undefined}>
                  <ReactionBar
                    chips={chipsWithQuickRow(postSummary)}
                    canReact={canReact}
                    onToggle={(emoji) => void react({ postId: post.id }, postReactions ?? [], emoji)}
                    onShowWho={(emoji) => openWho(postSummary, emoji)}
                    onAdd={() => openPicker({ postId: post.id }, postReactions ?? [], postSummary)}
                    testIDPrefix="post-reaction"
                  />
                </View>
              ) : null}

              <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.md, paddingTop: 4 }}>
                {/* Editing your own post — Whova cannot, and it is a top complaint. */}
                {mine && !editing ? (
                  <Pressable
                    onPress={() => {
                      setEditTitle(post.title);
                      setEditBody(post.body);
                      setEditing(true);
                    }}
                    accessibilityRole="button"
                    hitSlop={REACTION_SLOP}
                    style={{ justifyContent: 'center', ...webSlop({}, REACTION_SLOP) }}>
                    <Text tone="tint">Edit</Text>
                  </Pressable>
                ) : null}
                {canDelete && !editing ? (
                  <Pressable
                    onPress={deletePost}
                    disabled={deleting}
                    accessibilityRole="button"
                    accessibilityLabel="Delete this post"
                    accessibilityState={{ disabled: deleting }}
                    hitSlop={REACTION_SLOP}
                    testID="post-delete"
                    style={{ justifyContent: 'center', opacity: deleting ? 0.4 : 1, ...webSlop({}, REACTION_SLOP) }}>
                    <Text tone="danger">Delete</Text>
                  </Pressable>
                ) : null}
                <View style={{ flex: 1 }} />
                {isSample ? null : (
                  <SafetyMenu
                    target={{ type: 'communityPost', postId: post.id }}
                    authorId={blockable(post.authorId)}
                    authorName={listedName(post.authorId)}
                    subject="this post"
                  />
                )}
              </View>
              {filterError && editing ? (
                <Text variant="subhead" tone="danger" accessibilityLiveRegion="polite">
                  {filterError}
                </Text>
              ) : null}
            </View>

            {/* The count below is drawn from the loaded page, so a refused read
                renders a confident "0 replies" over a discussion. */}
            {repliesError ? (
              <View style={{ paddingTop: Spacing.md }}>
                <DataErrorBanner
                  error={repliesError}
                  subject="the replies to this topic"
                  onRetry={retryReplies}
                />
              </View>
            ) : (
              <Text
                variant="subhead"
                tone="secondary"
                accessibilityRole="header"
                style={{
                  fontWeight: '600',
                  paddingHorizontal: Layout.titleGutter - Layout.cardGutter,
                  paddingTop: 22,
                  paddingBottom: 8,
                }}>
                {repliesLoading ? ' ' : `${replies.length} ${replies.length === 1 ? 'reply' : 'replies'}`}
              </Text>
            )}

            {/*
              A heading with nothing under it. "0 replies" over 500pt of empty
              grey said only that the screen had finished loading; it did not say
              that the thread is open and that a reply is the next thing to do.
              Suppressed when the read failed, because the banner above already
              holds the floor.
            */}
            {!repliesError && !repliesLoading && replies.length === 0 ? (
              <Text
                variant="callout"
                tone="secondary"
                style={{ paddingHorizontal: Layout.titleGutter - Layout.cardGutter }}>
                {canReply ? 'No replies yet.' : 'No replies.'}
              </Text>
            ) : null}

            {focus ? (
              <Pressable
                onPress={() => setFocus(null)}
                accessibilityRole="button"
                testID="thread-back"
                style={{
                  minHeight: HIT_TARGET,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  paddingHorizontal: Layout.titleGutter - Layout.cardGutter,
                }}>
                <Icon name="chevron.left" size={14} weight="semibold" color={colors.tint} />
                <Text tone="tint">All replies</Text>
              </Pressable>
            ) : null}

            {/*
              Replies share one grouped card, separated by hairlines. A reply to
              a reply steps in under a thread line, two levels deep, and deeper
              branches sit behind "Continue thread" (T498, thread-core.ts).
            */}
            {rows.map((row, i) => {
              const first = i === 0;
              const last = i === rows.length - 1;
              if (row.kind === 'continue') {
                return (
                  <View
                    key={`continue-${row.parentId}`}
                    style={[
                      { backgroundColor: colors.surface },
                      groupEdge(colors.hairline, first, last),
                    ]}>
                    <Pressable
                      onPress={() => setFocus(row.parentId)}
                      accessibilityRole="button"
                      testID={`thread-continue-${row.parentId}`}
                      style={{
                        minHeight: HIT_TARGET,
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 6,
                        paddingLeft: Spacing.md + row.depth * THREAD_INDENT,
                        paddingRight: Spacing.md,
                      }}>
                      <Text tone="tint" variant="subhead" style={{ fontWeight: '600' }}>
                        Continue thread ({row.count} more)
                      </Text>
                      <Icon name="chevron.right" size={12} weight="semibold" color={colors.tint} />
                    </Pressable>
                    {!last ? (
                      <View style={{ height: HAIRLINE, backgroundColor: colors.hairline, marginLeft: Spacing.md }} />
                    ) : null}
                  </View>
                );
              }
              const r = row.node.reply;
              return (
                <View
                  key={r.id}
                  style={[
                    { backgroundColor: colors.surface },
                    groupEdge(colors.hairline, first, last),
                  ]}>
                  <ReplyRow
                    postId={post.id}
                    node={row.node}
                    depth={row.depth}
                    collapsed={row.collapsed}
                    canReact={canReact}
                    me={user?.uid}
                    author={authorOf(r.authorId)}
                    onReply={() => startReply(r)}
                    onDelete={
                      r.authorId === user?.uid && !isSample && canReactLive && !(r as Reply).pending
                        ? () => deleteReply(r.id)
                        : undefined
                    }
                    onToggleCollapsed={() => setCollapsed((c) => toggleCollapsed(c, r.id))}
                    onReact={react}
                    onPicker={openPicker}
                    onWho={openWho}
                    safety={
                      isSample ? null : (
                      <SafetyMenu
                        target={{ type: 'reply', postId: post.id, replyId: r.id }}
                        authorId={blockable(r.authorId)}
                        authorName={listedName(r.authorId)}
                        subject="this reply"
                      />
                      )
                    }
                  />
                  {!last ? (
                    <View
                      style={{ height: HAIRLINE, backgroundColor: colors.hairline, marginLeft: Spacing.md }}
                    />
                  ) : null}
                </View>
              );
            })}
          </ScrollView>

          {/*
            The reply box goes when the event does. `firestore.rules` refuses the
            write past the read-only boundary, so a box that still accepted a
            reply here would take what somebody typed and drop it.
          */}
          {canReply && filterError && !editing ? (
            <Text
              variant="subhead"
              tone="danger"
              accessibilityLiveRegion="polite"
              style={{ paddingHorizontal: Spacing.md, paddingTop: Spacing.sm }}>
              {filterError}
            </Text>
          ) : null}
          {canReply && replyingTo ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: Spacing.sm,
                paddingLeft: Spacing.md,
                paddingRight: 4,
                borderTopWidth: HAIRLINE,
                borderTopColor: colors.hairline,
                backgroundColor: colors.background,
              }}>
              <Text
                variant="subhead"
                tone="secondary"
                numberOfLines={1}
                style={{ flex: 1 }}
                testID="replying-to">
                Replying to {replyingTo.name}
              </Text>
              <Pressable
                onPress={() => setReplyingTo(null)}
                accessibilityRole="button"
                accessibilityLabel="Cancel reply"
                testID="replying-to-cancel"
                style={{ width: HIT_TARGET, height: HIT_TARGET, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="xmark" size={14} weight="semibold" color={colors.textSecondary} />
              </Pressable>
            </View>
          ) : null}
          {canReply ? (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'flex-end',
              gap: Spacing.sm,
              paddingHorizontal: 12,
              paddingTop: 8,
              // Clear of the iOS tab bar, which hid the reply box; the keyboard
              // covers the tab bar, so not while it is up.
              paddingBottom: 8 + (avoid.keyboardUp ? 0 : tabBarInset),
              borderTopWidth: HAIRLINE,
              borderTopColor: colors.hairline,
              backgroundColor: colors.background,
            }}>
            <TextInput
              ref={inputRef}
              value={draft}
              onChangeText={setDraft}
              placeholder="Reply"
              placeholderTextColor={colors.textTertiary}
              accessibilityLabel="Write a reply"
              style={{
                flex: 1,
                minHeight: COMPOSER_HEIGHT,
                backgroundColor: colors.surface,
                borderWidth: HAIRLINE,
                borderColor: colors.border,
                borderRadius: COMPOSER_HEIGHT / 2,
                paddingHorizontal: 16,
                paddingVertical: 9,
                fontSize: 16,
                color: colors.text,
              }}
            />
            <Pressable
              disabled={!draft.trim() || !user}
              onPress={async () => {
                if (!user) return;
                const body = draft.trim();
                if (findBlockedWord(body)) {
                  setFilterError(WORD_FILTER_MESSAGE);
                  return;
                }
                setFilterError(null);
                setDraft('');
                const parentId = replyingTo?.id ?? null;
                const result = await addReply(post.id, user.uid, body, parentId);
                // Put back what was typed rather than lose it to a refused write.
                if (!result.ok) {
                  setDraft((current) => current || body);
                  return;
                }
                setReplyingTo(null);
                if (parentId) {
                  // Open the branch if the new reply lands past the indent cap,
                  // and unfold its parent, so it is on screen.
                  setFocus(focusAfterReply(roots, parentId, focus));
                  setCollapsed((c) => {
                    if (!c.has(parentId)) return c;
                    const next = new Set(c);
                    next.delete(parentId);
                    return next;
                  });
                }
              }}
              accessibilityRole="button"
              accessibilityLabel="Send reply"
              accessibilityState={{ disabled: !draft.trim() || !user }}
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
                paddingBottom: Spacing.md + tabBarInset,
                borderTopWidth: HAIRLINE,
                borderTopColor: colors.hairline,
                backgroundColor: colors.background,
              }}>
              <Text variant="subhead" tone="secondary">
                The event is over.
              </Text>
            </View>
          )}
        </KeyboardAvoidingView>
      </View>
      <ReactionPicker
        visible={pickerOpen}
        onClose={() => setPickerOpen(false)}
        mine={picker.mine}
        onPick={picker.pick}
      />
      <WhoReactedSheet
        visible={whoOpen}
        onClose={() => setWhoOpen(false)}
        summary={who.summary}
        emoji={who.emoji}
        onSelect={(emoji) => setWho((w) => ({ ...w, emoji }))}
        person={(uid) => ({ name: nameFor(uid), face: face(uid, 32) })}
      />
    </>
  );
}

/**
 * One reply in the thread: its text, byline, reactions, a Reply button and,
 * when it has replies, the control that folds them away.
 *
 * Its own component so each reply holds its own reactions listener.
 */
function ReplyRow({
  postId,
  node,
  depth,
  collapsed,
  canReact,
  me,
  author,
  onReply,
  onDelete,
  onToggleCollapsed,
  onReact,
  onPicker,
  onWho,
  safety,
}: {
  postId: string;
  node: ThreadNode<Reply>;
  depth: number;
  collapsed: boolean;
  canReact: boolean;
  me: string | undefined;
  author: Author | undefined;
  onReply: () => void;
  /** Only on my own reply. */
  onDelete?: () => void;
  onToggleCollapsed: () => void;
  onReact: (target: ReactionTarget, raws: RawReaction[], emoji: string) => void;
  onPicker: (target: ReactionTarget, raws: RawReaction[], summary: ReactionSummary[]) => void;
  onWho: (summary: ReactionSummary[], emoji: string) => void;
  safety: ReactNode;
}) {
  const colors = useTheme();
  const r = node.reply;
  const target = useMemo(() => ({ postId, replyId: r.id }), [postId, r.id]);
  const { reactions } = useReactions(target);
  const raws = reactions ?? [];
  const summary = useMemo(() => summariseReactions(reactions ?? [], me), [reactions, me]);
  const hasReplies = node.children.length > 0;

  return (
    <View
      style={{
        flexDirection: 'row',
        paddingLeft: Spacing.md + Math.max(0, depth - 1) * THREAD_INDENT,
        paddingRight: Spacing.md,
      }}>
      {depth > 0 ? (
        // The thread line: which reply this one answers.
        <View
          style={{
            width: 2,
            borderRadius: 1,
            backgroundColor: colors.hairline,
            marginRight: THREAD_INDENT - 2,
            marginVertical: 6,
          }}
        />
      ) : null}
      <View style={{ flex: 1, paddingTop: 12, paddingBottom: 6, gap: 6 }}>
        <Text variant="callout">{r.body}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <CommunityByline
              author={author}
              time={relative(r.createdAt)}
              pending={r.pending}
              size={24}
              testID={`reply-byline-${r.id}`}
            />
          </View>
          {safety}
        </View>
        <View accessibilityLabel={reactionsSentence(summary) || undefined}>
          <ReactionBar
            chips={summary}
            canReact={canReact}
            onToggle={(emoji) => onReact(target, raws, emoji)}
            onShowWho={(emoji) => onWho(summary, emoji)}
            onAdd={() => onPicker(target, raws, summary)}
            testIDPrefix={`reply-reaction-${r.id}`}
          />
        </View>
        {canReact || hasReplies || onDelete ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.lg }}>
            {canReact ? (
              <Pressable
                onPress={onReply}
                accessibilityRole="button"
                accessibilityLabel="Reply to this reply"
                hitSlop={REACTION_SLOP}
                testID={`reply-button-${r.id}`}
                style={{ minHeight: 28, justifyContent: 'center', ...webSlop({}, REACTION_SLOP) }}>
                <Text variant="subhead" tone="secondary" style={{ fontWeight: '600' }}>
                  Reply
                </Text>
              </Pressable>
            ) : null}
            {onDelete ? (
              <Pressable
                onPress={onDelete}
                accessibilityRole="button"
                accessibilityLabel="Delete this reply"
                hitSlop={REACTION_SLOP}
                testID={`reply-delete-${r.id}`}
                style={{ minHeight: 28, justifyContent: 'center', ...webSlop({}, REACTION_SLOP) }}>
                <Text variant="subhead" tone="danger" style={{ fontWeight: '600' }}>
                  Delete
                </Text>
              </Pressable>
            ) : null}
            {hasReplies ? (
              <Pressable
                onPress={onToggleCollapsed}
                accessibilityRole="button"
                accessibilityState={{ expanded: !collapsed }}
                hitSlop={REACTION_SLOP}
                testID={`reply-collapse-${r.id}`}
                style={{ minHeight: 28, justifyContent: 'center', ...webSlop({}, REACTION_SLOP) }}>
                <Text variant="subhead" tone="secondary" style={{ fontWeight: '600' }}>
                  {collapsed
                    ? `Show ${node.descendants} ${node.descendants === 1 ? 'reply' : 'replies'}`
                    : 'Hide replies'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}
