import { useMemo, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { doc } from 'firebase/firestore';

import {
  DELETED_USER_ID,
  DELETED_USER_NAME,
  COLLECTIONS,
  WORD_FILTER_MESSAGE,
  findBlockedWord,
  type CommunityPostDoc,
  type WithId,
} from '@kgc/shared';

import { webSlop } from '@/components/a11y';
import { Avatar } from '@/components/avatar';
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
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { useAppAccess } from '@/lib/data/app-access';
import {
  addReply,
  categoryLabel,
  editPost,
  toggleReaction,
  useMyReactions,
  useReactionCounts,
  useReplies,
} from '@/lib/data/community';
import { useDirectory, type DirectoryEntry } from '@/lib/data/directory';
import { useBlocked } from '@/lib/data/safety';
import { useDocument } from '@/lib/data/use-document';
import { getDb } from '@/lib/firebase/client';

import { relative } from './index';

type Post = WithId<CommunityPostDoc>;

/**
 * Slop around the thumb and Edit, which are drawn as bare text at 22pt.
 *
 * 11 each side rather than 8: `webSlop` has to take the browser target to 44
 * on its own, and 22 + 8 + 8 is 38.
 */
const REACTION_SLOP = { top: 11, bottom: 11, left: 11, right: 11 };

/** The round reply field and send button, as on a message thread. */
const COMPOSER_HEIGHT = 40;

/** A thread: the post, its replies, and a composer pinned to the keyboard. */
export default function PostScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useTheme();
  // Android draws edge-to-edge and never resizes for the keyboard.
  const keyboard = useAndroidKeyboardInset();
  const tabBarInset = useTabBarInset();
  const { user, profile } = useAuth();
  const { writesOpen } = useAppAccess();

  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(false);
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
  const {
    data: post,
    status: postStatus,
    error: postError,
    retry: retryPost,
  } = useDocument<Post>(
    () => (id ? doc(getDb(), COLLECTIONS.communityPosts, id) : null),
    [id],
    (docId, d) => ({ id: docId, ...d }) as Post,
  );
  // Settled and absent, which is different from settled and refused.
  const missing = postStatus === 'ready' && !post;

  const { replies: allReplies, error: repliesError, retry: retryReplies } = useReplies(id);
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
  const { people } = useDirectory();
  const listed = useMemo(() => {
    const map = new Map<string, DirectoryEntry>();
    for (const p of people ?? []) map.set(p.uid, p);
    return map;
  }, [people]);
  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const [uid, p] of listed) map.set(uid, p.name);
    return map;
  }, [listed]);
  /** The author's face beside a byline (T496). Nothing for someone unlisted. */
  const face = (authorId: string | undefined, size: number) => {
    if (!authorId) return null;
    if (authorId === user?.uid) {
      return (
        <Avatar
          name={profile?.name ?? 'You'}
          photoURL={profile?.photoURL}
          company={profile?.company}
          seed={authorId}
          interests={profile?.interests}
          variant={profile?.avatarVariant}
          size={size}
          self
        />
      );
    }
    const p = listed.get(authorId);
    return p ? (
      <Avatar
        name={p.name}
        photoURL={p.photoURL}
        company={p.company}
        seed={p.uid}
        interests={p.interests}
        variant={p.avatarVariant}
        size={size}
      />
    ) : null;
  };
  const byline = (authorId: string | undefined, at: Parameters<typeof relative>[0]) => {
    const who =
      authorId && authorId === user?.uid
        ? 'You'
        : authorId === DELETED_USER_ID
          ? DELETED_USER_NAME
          : (names.get(authorId ?? '') ?? 'Attendee');
    return `${who}, ${relative(at)}`;
  };
  const reacted = useMyReactions(user?.uid, id ? [id] : []);
  // `post.reactionCount` is trigger-owned and nothing has ever incremented it,
  // so this screen printed "👍 0" however many people had reacted. Counted
  // instead — one aggregation, because there is one post here.
  const { counts: likes, adjust: adjustLikes } = useReactionCounts(post ? [post] : null);

  // Above the early returns — see the note in `agenda/[id].tsx`.
  const header = <PushedHeader backTitle="Community" backHref="/community" />;

  if (postError) {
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
  if (!post) {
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
  const iReacted = reacted.has(post.id);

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
        style={{ flex: 1, backgroundColor: colors.background, paddingBottom: keyboard.inset }}>
        <KeyboardAvoidingView
          style={{ flex: 1, backgroundColor: colors.background }}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          keyboardVerticalOffset={90}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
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
              <Text variant="label" tone="teal">
                {categoryLabel(post.category)}
              </Text>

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
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    {face(post.authorId, 28)}
                    <Text variant="subhead" tone="tertiary" style={{ flexShrink: 1 }}>
                      {byline(post.authorId, post.createdAt)}
                    </Text>
                  </View>
                  <Text variant="paragraph" tone="body">
                    {post.body}
                  </Text>
                  {post.editedAt ? (
                    <Text variant="caption" tone="tertiary">
                      Edited
                    </Text>
                  ) : null}
                </>
              )}

              <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.md, paddingTop: 4 }}>
                <Pressable
                  onPress={async () => {
                    if (!user) return;
                    const on = !iReacted;
                    const result = await toggleReaction(post.id, user.uid, on);
                    // Moved only on a write that landed. The thumb itself is a
                    // live listener on the reader's own document and needs no
                    // help; the total does, because nothing it listens to changes.
                    if (result.ok) adjustLikes(post.id, on ? 1 : -1);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={iReacted ? 'Remove your reaction' : 'React to this post'}
                  accessibilityState={{ selected: iReacted }}
                  hitSlop={REACTION_SLOP}
                  style={{ justifyContent: 'center', ...webSlop({}, REACTION_SLOP) }}>
                  <Text tone={iReacted ? 'tint' : 'secondary'}>
                    {/* A dash until the count arrives — see `useSubcollectionCounts`. */}
                    👍 {likes?.[post.id] ?? '—'}
                  </Text>
                </Pressable>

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
                <View style={{ flex: 1 }} />
                <SafetyMenu
                  target={{ type: 'communityPost', postId: post.id }}
                  authorId={blockable(post.authorId)}
                  authorName={names.get(post.authorId)}
                  subject="this post"
                />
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
                {replies.length} {replies.length === 1 ? 'reply' : 'replies'}
              </Text>
            )}

            {/*
              A heading with nothing under it. "0 replies" over 500pt of empty
              grey said only that the screen had finished loading; it did not say
              that the thread is open and that a reply is the next thing to do.
              Suppressed when the read failed, because the banner above already
              holds the floor.
            */}
            {!repliesError && replies.length === 0 ? (
              <Text
                variant="callout"
                tone="secondary"
                style={{ paddingHorizontal: Layout.titleGutter - Layout.cardGutter }}>
                {writesOpen ? 'No replies yet.' : 'No replies.'}
              </Text>
            ) : null}

            {/* Replies share one grouped card, separated by inset hairlines. */}
            {replies.map((r, i) => (
              <View
                key={r.id}
                style={[
                  { backgroundColor: colors.surface },
                  groupEdge(colors.hairline, i === 0, i === replies.length - 1),
                ]}>
                <View style={{ paddingHorizontal: Spacing.md, paddingTop: 12, paddingBottom: 4, gap: 4 }}>
                  <Text variant="callout">{r.body}</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    {face(r.authorId, 22)}
                    <Text variant="subhead" tone="tertiary" style={{ flex: 1 }}>
                      {byline(r.authorId, r.createdAt)}
                    </Text>
                    <SafetyMenu
                      target={{ type: 'reply', postId: post.id, replyId: r.id }}
                      authorId={blockable(r.authorId)}
                      authorName={names.get(r.authorId)}
                      subject="this reply"
                    />
                  </View>
                </View>
                {i < replies.length - 1 ? (
                  <View
                    style={{ height: HAIRLINE, backgroundColor: colors.hairline, marginLeft: Spacing.md }}
                  />
                ) : null}
              </View>
            ))}
          </ScrollView>

          {/*
            The reply box goes when the event does. `firestore.rules` refuses the
            write past the read-only boundary, so a box that still accepted a
            reply here would take what somebody typed and drop it.
          */}
          {writesOpen && filterError && !editing ? (
            <Text
              variant="subhead"
              tone="danger"
              accessibilityLiveRegion="polite"
              style={{ paddingHorizontal: Spacing.md, paddingTop: Spacing.sm }}>
              {filterError}
            </Text>
          ) : null}
          {writesOpen ? (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'flex-end',
              gap: Spacing.sm,
              paddingHorizontal: 12,
              paddingTop: 8,
              // Clear of the iOS tab bar, which hid the reply box.
              paddingBottom: 8 + tabBarInset,
              borderTopWidth: HAIRLINE,
              borderTopColor: colors.hairline,
              backgroundColor: colors.background,
            }}>
            <TextInput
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
                const result = await addReply(post.id, user.uid, body);
                // Put back what was typed rather than lose it to a refused write.
                if (!result.ok) setDraft((current) => current || body);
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
    </>
  );
}
