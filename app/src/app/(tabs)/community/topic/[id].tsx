import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, FlatList, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';

import { canDeleteOwnTopic, realTopicReplacing } from '@kgc/shared';

import { Button } from '@/components/button';
import { usePostComposer } from '@/components/community-composer';
import { CommunityPostCard } from '@/components/community-post-card';
import { DataError } from '@/components/data-error';
import { EmptyState } from '@/components/empty-state';
import { PushedHeader } from '@/components/pushed-header';
import { Text } from '@/components/text';
import { HAIRLINE, Layout, Radius, Spacing } from '@/constants/theme';
import { isFixtureId } from '@/data/demo/ids';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { useAppAccess } from '@/lib/data/app-access';
import { useCommunityAuthors } from '@/lib/data/community-authors';
import {
  removeOwnTopic,
  useCommunityPosts,
  useCommunityTopics,
  useReactionCounts,
  useReplyCounts,
  type Post,
} from '@/lib/data/community';
import { followFiledTopic } from '@/lib/data/community-follow-core';
import { useBlocked } from '@/lib/data/safety';

import { relative, relativeMs } from '../index';

/**
 * One topic (T541): its name and description, who started it, a New post
 * button that files straight into it, and its posts, newest first, drawn
 * exactly as on the board. The person who started it can delete it while it
 * is empty.
 */
export default function TopicScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useTheme();
  const router = useRouter();
  const { user, isDemo } = useAuth();
  const { writesOpen } = useAppAccess();
  const topicsState = useCommunityTopics();
  const topic = id ? topicsState.byId.get(id) : undefined;
  // A sample topic gives way to the real topic of its name once anyone posts
  // in it (T584). Follow it there instead of showing "Topic removed".
  const lastTitle = useRef<string | undefined>(undefined);
  if (topic) lastTitle.current = topic.sample ? topic.title : undefined;
  const successor = topic ? undefined : realTopicReplacing(lastTitle.current, topicsState.topics);
  useEffect(() => {
    if (successor && successor.id !== id) {
      router.replace({ pathname: '/community/topic/[id]', params: { id: successor.id } });
    }
  }, [successor, id, router]);
  const authorOf = useCommunityAuthors();
  const { blocked } = useBlocked();
  const [deleting, setDeleting] = useState(false);

  const { posts: raw, error, loading, retry } = useCommunityPosts(id ?? null);
  const posts = useMemo(
    () =>
      (raw ?? [])
        .filter((p) => !blocked.has(p.authorId))
        .sort(
          (a, b) =>
            Number(isFixtureId(a.id)) - Number(isFixtureId(b.id)) ||
            (b.createdAt?.toMillis?.() ?? Number.MAX_SAFE_INTEGER) - (a.createdAt?.toMillis?.() ?? Number.MAX_SAFE_INTEGER),
        ),
    [raw, blocked],
  );
  const replyCounts = useReplyCounts(posts);
  const { counts: likeCounts } = useReactionCounts(posts);
  // Whether this screen is the one in front right now. A ref, because the
  // acknowledgement below arrives in a callback made long before (T595).
  const focused = useRef(false);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      return () => {
        focused.current = false;
      };
    }, []),
  );
  const composer = usePostComposer({
    topics: topicsState.topics,
    // A post in a sample topic starts the real one: show that page (T584),
    // but only if the person is still here when the server answers (T595).
    onFiled: (topicId) => {
      if (followFiledTopic(topicId, id, focused.current)) {
        router.replace({ pathname: '/community/topic/[id]', params: { id: topicId } });
      }
    },
  });
  const canWrite = !!user && writesOpen && !isDemo;

  const header = <PushedHeader backTitle="Community" backHref="/community" />;

  if (!topic) {
    if (successor) return header;
    return (
      <>
        {header}
        {topicsState.error ? (
          <DataError error={topicsState.error} subject="this topic" onRetry={topicsState.retry} />
        ) : topicsState.ready ? (
          <EmptyState icon="trash" title="Topic removed" />
        ) : (
          <View style={{ flex: 1, backgroundColor: colors.background }} />
        )}
      </>
    );
  }

  const creator = topic.createdBy ? authorOf(topic.createdBy) : undefined;
  const deletable = canDeleteOwnTopic(topic, user?.uid, raw?.length ?? 0);

  const confirmDelete = () =>
    Alert.alert('Delete this topic?', 'It has no posts. It goes for everyone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          if (!user) return;
          setDeleting(true);
          const r = await removeOwnTopic(user.uid, topic);
          setDeleting(false);
          if (r.ok) router.back();
          else Alert.alert('Could not delete the topic', 'Somebody may have just posted in it.');
        },
      },
    ]);

  return (
    <>
      {header}
      <FlatList<Post>
        style={{ flex: 1, backgroundColor: colors.background }}
        contentInsetAdjustmentBehavior="automatic"
        data={posts}
        keyExtractor={(p) => p.id}
        contentContainerStyle={{ paddingBottom: Spacing.xxl, flexGrow: 1 }}
        ItemSeparatorComponent={() => <View style={{ height: Layout.cardGap }} />}
        ListHeaderComponent={
          <View
            style={{
              marginHorizontal: Layout.cardGutter,
              marginTop: Spacing.sm,
              marginBottom: Spacing.md,
              padding: Spacing.md,
              gap: Spacing.sm,
              borderRadius: Radius.lg,
              borderWidth: HAIRLINE,
              borderColor: colors.hairline,
              backgroundColor: colors.surface,
            }}>
            <Text variant="label" tone="teal">
              {topic.pinned ? 'Pinned topic' : topic.sample ? 'Sample topic' : 'Topic'}
            </Text>
            <Text variant="title2" accessibilityRole="header" testID="topic-heading">
              {topic.title}
            </Text>
            {topic.description ? (
              <Text variant="callout" tone="secondary">
                {topic.description}
              </Text>
            ) : null}
            <Text variant="subhead" tone="tertiary">
              {[
                creator ? `Started by ${creator.isMe ? 'you' : creator.name}` : null,
                topic.createdAt ? relativeMs(topic.createdAt) : null,
                `${posts.length} ${posts.length === 1 ? 'post' : 'posts'}`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
            {canWrite || deletable ? (
              <View style={{ flexDirection: 'row', gap: Spacing.sm, paddingTop: 4, flexWrap: 'wrap' }}>
                {canWrite ? (
                  <Button
                    label="New post"
                    icon="square.and.pencil"
                    onPress={() => composer.open(topic.title)}
                    testID="topic-new-post"
                  />
                ) : null}
                {deletable ? (
                  <Button
                    label="Delete topic"
                    variant="text"
                    busy={deleting}
                    onPress={confirmDelete}
                    testID="topic-delete"
                  />
                ) : null}
              </View>
            ) : null}
          </View>
        }
        renderItem={({ item }) => (
          <CommunityPostCard
            testID={`post-${item.id}`}
            title={item.title}
            preview={item.body}
            author={authorOf(item.authorId)}
            time={relative(item.createdAt)}
            pending={item.pending}
            replies={replyCounts?.[item.id]}
            likes={likeCounts?.[item.id]}
            onPress={() => router.push({ pathname: '/community/[id]', params: { id: item.id } })}
          />
        )}
        ListEmptyComponent={
          error ? (
            <DataError error={error} subject="this topic's posts" onRetry={retry} />
          ) : loading ? null : (
            <EmptyState
              icon="bubble.left.and.bubble.right"
              title="No posts yet"
              message={canWrite ? 'Be the first to post here.' : undefined}
            />
          )
        }
      />
      {composer.element}
    </>
  );
}
