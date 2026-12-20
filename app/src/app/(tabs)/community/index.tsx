import { useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, View } from 'react-native';
import { SponsorBanner } from '@/components/sponsor-banner';
import Animated from 'react-native-reanimated';
import { useRouter } from 'expo-router';

import { searchTopics, sortTopics, topicActivity, type Timestamp, type TopicRecord } from '@kgc/shared';

import { DECORATIVE, webSlop } from '@/components/a11y';
import { BottomSheet } from '@/components/bottom-sheet';
import { IntroPostPrompt } from '@/components/intro-post-prompt';
import { usePostComposer, useTopicComposer } from '@/components/community-composer';
import { CommunityPostCard } from '@/components/community-post-card';
import { DataError, DataErrorBanner } from '@/components/data-error';
import { EmptyState } from '@/components/empty-state';
import { SkeletonBlock, SkeletonScreen } from '@/components/skeleton';
import { Chevron, Icon } from '@/components/icon';
import { Text } from '@/components/text';
import { RoundIconButton } from '@/components/round-button';
import { SegmentedControl } from '@/components/segmented-control';
import { SAMPLE_NOTE, TabHeader } from '@/components/tab-header';
import { isFixtureId } from '@/data/demo/ids';
import { useCollapsingTitle } from '@/hooks/use-collapsing-title';
import { usePullToRefresh } from '@/hooks/use-pull-to-refresh';
import { HAIRLINE, HIT_TARGET, Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { useAppAccess } from '@/lib/data/app-access';
import { useAnnouncements } from '@/lib/data/announcements';
import { useAnnouncementsSeen } from '@/lib/data/announcements-seen';
import { countNew, newLabel } from '@/lib/data/announcements-seen-core';
import { useBlocked } from '@/lib/data/safety';
import { useCommunityAuthors } from '@/lib/data/community-authors';
import {
  topicOfPost,
  useCommunityPosts,
  useCommunityTopics,
  useReactionCounts,
  useReplyCounts,
  type Post,
} from '@/lib/data/community';

/**
 * Slop around a bare text control, restated for the browser by `webSlop`.
 *
 * 12 rather than 8 above and below: the row is a 20pt subhead, and `webSlop`
 * has to reach `HIT_TARGET` on its own.
 */
const SORT_SLOP = { top: 12, bottom: 12, left: Spacing.sm, right: Spacing.sm };

/**
 * How the board is ordered.
 *
 * These sort the *loaded page* — `useCommunityPosts` fetches the newest 50 in
 * `createdAt desc` and this reorders those in memory. That is honest for a board
 * of this size and needs no second composite index; if the board ever outgrows
 * one page, sorting has to move into the query and each option needs its own
 * index entry before it can ship.
 */
/**
 * Both `replies` and `liked` sort by counted values rather than by
 * `post.replyCount` / `post.reactionCount`. Those two fields are function-owned,
 * there are no functions yet, and they are zero on every post — so each option
 * was an expensive no-op that reordered nothing while looking like a working
 * control. `newest` is the only one that ever sorted by data that moves.
 */
type Counts = Record<string, number> | null;

/** One signature for all three, so the call site cannot pass the wrong tally. */
type Compare = (a: Post, b: Post, replies: Counts, likes: Counts) => number;

const SORTS = [
  {
    id: 'newest',
    label: 'Newest',
    compare: (a: Post, b: Post) => millis(b.createdAt) - millis(a.createdAt),
  },
  {
    id: 'replies',
    label: 'Most replies',
    compare: (a: Post, b: Post, replies: Counts) =>
      (replies?.[b.id] ?? 0) - (replies?.[a.id] ?? 0),
  },
  {
    id: 'liked',
    label: 'Most liked',
    compare: (a: Post, b: Post, _replies: Counts, likes: Counts) =>
      (likes?.[b.id] ?? 0) - (likes?.[a.id] ?? 0),
  },
] as const satisfies readonly { id: string; label: string; compare: Compare }[];

type SortId = (typeof SORTS)[number]['id'];

/** The two halves of the tab (T541). */
const VIEWS = ['Posts', 'Topics'] as const;

/**
 * The community board.
 *
 * Two views over one board (T541). **Posts** is every post, newest first by
 * default, each card naming its topic. **Topics** lists the topics people
 * have made, pinned ones first and then by recent activity, and a topic
 * opens its own list of posts. The organizers' announcements stay the one
 * pinned board above both.
 *
 * Topics come from people (owner, 2026-12-07): there is no built-in list.
 * The composer has a Topic field that offers matching topics as you type and
 * makes a new one from text that matches none; the New topic button starts
 * one with no post yet. See `packages/shared/src/community-topics.ts`.
 *
 * ## What is deliberately not here
 *
 * **Whova's four filter chips** (All / Following / From organizers / New) and
 * the **Follow** pill need state this app does not store: there is no
 * post-follow collection, no author role on a post, and no read marker. A pill
 * that toggled local state and forgot it on the next render would promise
 * notifications that never arrive.
 */
export default function CommunityScreen() {
  const collapse = useCollapsingTitle();
  const colors = useTheme();
  const router = useRouter();
  const { user, isDemo } = useAuth();
  const { writesOpen } = useAppAccess();
  const [view, setView] = useState(0);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortId>('newest');
  const [sorting, setSorting] = useState(false);
  const postsRef = useRef<FlatList<Post>>(null);
  const topicsRef = useRef<FlatList<TopicRecord>>(null);
  const canWrite = !!user && writesOpen && !isDemo;

  const board = useCommunityPosts(null);
  const { posts: allPosts, loading, error, retry } = board;
  const topicsState = useCommunityTopics();
  const { byId } = topicsState;
  // Posts by people I blocked are left out before anything counts or sorts them.
  const { blocked } = useBlocked();
  const posts = useMemo(
    () => (allPosts ? allPosts.filter((p) => !blocked.has(p.authorId)) : allPosts),
    [allPosts, blocked],
  );
  const replyCounts = useReplyCounts(posts);
  const { counts: likeCounts } = useReactionCounts(posts);
  // One byline for everyone, mine included (T541).
  const authorOf = useCommunityAuthors();

  const {
    announcements,
    error: announcementsError,
    retry: retryAnnouncements,
  } = useAnnouncements();
  const { seenUpTo } = useAnnouncementsSeen(user?.uid);
  // Pull to refresh (T539): the board, the topics and the announcements.
  const { refreshControl } = usePullToRefresh([retry, topicsState.retry, retryAnnouncements]);
  // Undefined while the stored mark loads: no count rather than a flash of one.
  const newCount =
    seenUpTo === undefined
      ? 0
      : countNew(announcements.map((a) => a.createdAt?.toMillis?.() ?? null), seenUpTo);

  const visiblePosts = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const compare = SORTS.find((s) => s.id === sort)!.compare;
    // Real posts stay above the sample ones whatever the order (T503).
    const sampleLast = (a: Post, b: Post) => Number(isFixtureId(a.id)) - Number(isFixtureId(b.id));
    return (posts ?? [])
      .filter((p) => {
        if (!needle) return true;
        const topic = topicOfPost(p, byId)?.title ?? '';
        return `${p.title} ${p.body} ${topic}`.toLowerCase().includes(needle);
      })
      .sort((a, b) => sampleLast(a, b) || compare(a, b, replyCounts, likeCounts));
  }, [posts, search, sort, replyCounts, likeCounts, byId]);

  // Newest post per topic on the loaded page, for activity and counts.
  const perTopic = useMemo(() => {
    const newest = new Map<string, number>();
    const count = new Map<string, number>();
    for (const p of posts ?? []) {
      if (!p.category) continue;
      newest.set(p.category, Math.max(newest.get(p.category) ?? 0, millis(p.createdAt) || Number.MAX_SAFE_INTEGER));
      count.set(p.category, (count.get(p.category) ?? 0) + 1);
    }
    return { newest, count };
  }, [posts]);
  const visibleTopics = useMemo(
    () => sortTopics(searchTopics(topicsState.topics, search), perTopic.newest),
    [topicsState.topics, search, perTopic],
  );

  const openTopic = (id: string) => router.push({ pathname: '/community/topic/[id]', params: { id } });
  const composer = usePostComposer({ topics: topicsState.topics });
  const topicComposer = useTopicComposer({
    topics: topicsState.topics,
    onCreated: openTopic,
  });

  const sortLabel = SORTS.find((s) => s.id === sort)!.label;

  // Changing the filter, the query or the order changes what the list *is*; a
  // retained scroll offset then opens it halfway down a different board.
  const toTop = () => {
    postsRef.current?.scrollToOffset({ offset: 0, animated: false });
    topicsRef.current?.scrollToOffset({ offset: 0, animated: false });
  };
  // A search keystroke with the title collapsed stops at the collapse distance,
  // so the title stays shut and the search field does not drop (T574).
  const toSearchTop = () => {
    const collapsed = collapse.enabled.value === 1 && collapse.offset.value >= collapse.distance.value;
    const offset = collapsed ? collapse.distance.value : 0;
    postsRef.current?.scrollToOffset({ offset, animated: false });
    topicsRef.current?.scrollToOffset({ offset, animated: false });
  };

  const pinned =
    announcementsError && !error ? (
      // A refused read of announcements must not silently remove the entrance
      // to the board organizers publish room changes on.
      <DataErrorBanner
        error={announcementsError}
        subject="organizer announcements"
        onRetry={retryAnnouncements}
      />
    ) : !search.trim() && announcements.length ? (
      <OrganizerRow
        latest={announcements[0].title}
        count={announcements.length}
        newCount={newCount}
        onPress={() => router.push('/community/announcements')}
      />
    ) : null;

  const header = (
    <TabHeader
      collapse={collapse}
      title="Community"
      note={board.hasSample ? SAMPLE_NOTE : undefined}
      trailing={
        canWrite ? (
          <RoundIconButton icon="plus" variant="accent" label="New post" onPress={() => composer.open()} />
        ) : null
      }
      search={{
        value: search,
        onChangeText: (next) => {
          setSearch(next);
          toSearchTop();
        },
        placeholder: view === 0 ? 'Search posts' : 'Search topics',
      }}>
      <View style={{ paddingHorizontal: Layout.cardGutter, paddingTop: 12 }}>
        <SegmentedControl
          options={VIEWS}
          value={view}
          onChange={(next) => {
            setView(next);
            toTop();
          }}
          label="Show posts or topics"
        />
      </View>
    </TabHeader>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      {header}

      {view === 0 ? (
        <Animated.FlatList
          {...collapse.scrollProps}
          ref={postsRef}
          data={visiblePosts}
          refreshControl={refreshControl}
          // The tab bar floats over the screen on iOS 26+, and iOS only insets
          // the first scroll view it finds, which here is not this one.
          contentInsetAdjustmentBehavior="automatic"
          keyExtractor={(p) => p.id}
          contentContainerStyle={{ flexGrow: 1, paddingBottom: Spacing.xxl }}
          ListHeaderComponent={
            <View style={{ gap: 12, paddingTop: 8 }}>
              {pinned}
              {/* Sponsor banner, Community feed (T566): under the pinned posts, above the feed. */}
              <SponsorBanner placement="community" />
              {/* How many posts, and the sort, which opens a sheet. */}
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  paddingHorizontal: Layout.titleGutter,
                }}>
                <Text variant="subhead" tone="secondary" style={{ fontWeight: '600' }}>
                  {loading || error
                    ? ' '
                    : `${visiblePosts.length} ${visiblePosts.length === 1 ? 'post' : 'posts'}`}
                </Text>
                <Pressable
                  onPress={() => setSorting(true)}
                  accessibilityRole="button"
                  accessibilityLabel={`Sort by ${sortLabel}`}
                  hitSlop={SORT_SLOP}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: Spacing.xs,
                    opacity: pressed ? 0.4 : 1,
                    ...webSlop({}, SORT_SLOP),
                  })}>
                  <Text variant="subhead" tone="tint" style={{ fontWeight: '600' }}>
                    {sortLabel}
                  </Text>
                  <Icon name="chevron.down" size={12} color={colors.tint} />
                </Pressable>
              </View>
            </View>
          }
          ItemSeparatorComponent={() => <View style={{ height: Layout.cardGap }} />}
          renderItem={({ item }) => (
            <CommunityPostCard
              testID={`post-${item.id}`}
              topic={topicOfPost(item, byId)?.title}
              title={item.title}
              preview={item.body}
              imageUrl={item.imageUrl}
              author={authorOf(item.authorId)}
              time={relative(item.createdAt)}
              pending={item.pending}
              replies={replyCounts?.[item.id]}
              likes={likeCounts?.[item.id]}
              onPress={() => router.push({ pathname: '/community/[id]', params: { id: item.id } })}
            />
          )}
          ListEmptyComponent={
            // Before this branch existed, a refused read of the board rendered
            // an invitation to be the first to post to a board that already
            // had fifty posts on it.
            error ? (
              <DataError error={error} subject="the community board" onRetry={retry} />
            ) : loading ? (
              // The board can sit here well past the SDK's ten-second offline
              // threshold, and `SkeletonScreen` says so out loud.
              <View style={{ padding: Spacing.md, gap: Spacing.md }}>
                <SkeletonScreen
                  label="the community board"
                  slowNotice="Still loading. Check your connection.">
                  {[0, 1, 2].map((i) => (
                    <View key={i} style={{ gap: Spacing.sm }}>
                      <SkeletonBlock width="35%" height={12} />
                      <SkeletonBlock width="80%" height={18} />
                      <SkeletonBlock width="60%" height={14} />
                    </View>
                  ))}
                </SkeletonScreen>
              </View>
            ) : (
              <EmptyState
                icon="bubble.left.and.bubble.right"
                title={search.trim() ? 'No matching posts' : 'Not inputted yet'}
                message={search.trim() ? 'Try another word.' : undefined}
              />
            )
          }
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        />
      ) : (
        <Animated.FlatList
          {...collapse.scrollProps}
          ref={topicsRef}
          refreshControl={refreshControl}
          data={visibleTopics}
          contentInsetAdjustmentBehavior="automatic"
          keyExtractor={(t) => t.id}
          contentContainerStyle={{ flexGrow: 1, paddingBottom: Spacing.xxl }}
          ListHeaderComponent={
            <View style={{ gap: 12, paddingTop: 8 }}>
              {pinned}
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  paddingHorizontal: Layout.titleGutter,
                }}>
                <Text variant="subhead" tone="secondary" style={{ fontWeight: '600' }}>
                  {topicsState.ready
                    ? `${visibleTopics.length} ${visibleTopics.length === 1 ? 'topic' : 'topics'}`
                    : ' '}
                </Text>
                {canWrite ? (
                  <Pressable
                    onPress={topicComposer.open}
                    accessibilityRole="button"
                    accessibilityLabel="New topic"
                    testID="new-topic"
                    hitSlop={SORT_SLOP}
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: Spacing.xs,
                      opacity: pressed ? 0.4 : 1,
                      ...webSlop({}, SORT_SLOP),
                    })}>
                    <Icon name="plus.circle.fill" size={16} color={colors.tint} />
                    <Text variant="subhead" tone="tint" style={{ fontWeight: '600' }}>
                      New topic
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          }
          ItemSeparatorComponent={() => <View style={{ height: Layout.cardGap }} />}
          renderItem={({ item }) => (
            <TopicRow
              topic={item}
              // Counted when the whole board is loaded: `postCount` still
              // includes posts their author deleted or a moderator hid (T611).
              posts={
                board.complete && !item.sample
                  ? (perTopic.count.get(item.id) ?? 0)
                  : Math.max(item.postCount, perTopic.count.get(item.id) ?? 0)
              }
              activity={topicActivity(item, perTopic.newest.get(item.id) ?? 0)}
              onPress={() => openTopic(item.id)}
            />
          )}
          ListEmptyComponent={
            topicsState.error ? (
              <DataError error={topicsState.error} subject="the topics" onRetry={topicsState.retry} />
            ) : !topicsState.ready ? null : (
              <EmptyState
                icon="bubble.left.and.bubble.right"
                title={search.trim() ? 'No matching topics' : 'No topics yet'}
                message={
                  search.trim()
                    ? 'Try another word.'
                    : canWrite
                      ? 'Start one, or type a topic when you post.'
                      : undefined
                }
              />
            )
          }
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        />
      )}

      <SortSheet
        visible={sorting}
        value={sort}
        onClose={() => setSorting(false)}
        onSelect={(next) => {
          setSort(next);
          setSorting(false);
          toTop();
        }}
      />
      {composer.element}
      {/* "Say hi to everyone" on a first visit (T555). */}
      {canWrite ? (
        <IntroPostPrompt
          topics={topicsState.topics}
          hasPosted={!!(allPosts ?? []).some((p) => p.authorId === user?.uid && !isFixtureId(p.id))}
          ready={!loading && !error && topicsState.ready}
        />
      ) : null}
      {topicComposer.element}
    </View>
  );
}

/**
 * One topic in the Topics list: its name, its description, how many posts
 * and when it was last active, and a pin when the organizers pinned it.
 */
function TopicRow({
  topic,
  posts,
  activity,
  onPress,
}: {
  topic: TopicRecord;
  posts: number;
  activity: number;
  onPress: () => void;
}) {
  const colors = useTheme();
  const meta = [
    `${posts} ${posts === 1 ? 'post' : 'posts'}`,
    activity ? `active ${relativeMs(activity)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <Pressable
      onPress={onPress}
      testID={`topic-${topic.id}`}
      accessibilityRole="button"
      accessibilityLabel={[topic.pinned ? 'Pinned' : null, topic.title, topic.description, meta]
        .filter(Boolean)
        .join('. ')}
      style={({ pressed }) => ({
        marginHorizontal: Layout.cardGutter,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 16,
        paddingVertical: 14,
        borderRadius: Radius.lg,
        borderWidth: HAIRLINE,
        borderColor: colors.hairline,
        backgroundColor: pressed ? colors.surfacePressed : colors.surface,
      })}>
      <View
        style={{
          width: 36,
          height: 36,
          borderRadius: 10,
          backgroundColor: colors.fill,
          alignItems: 'center',
          justifyContent: 'center',
        }}
        {...DECORATIVE}>
        <Text variant="heading" tone="teal">
          #
        </Text>
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {topic.pinned ? <Icon name="pin.fill" size={13} color={colors.tint} /> : null}
          <Text variant="heading" numberOfLines={2} style={{ fontSize: 16, lineHeight: 21, flexShrink: 1 }}>
            {topic.title}
          </Text>
          {topic.sample ? (
            <Text variant="label" tone="tertiary">
              Sample
            </Text>
          ) : null}
        </View>
        {topic.description ? (
          <Text variant="subhead" tone="secondary" numberOfLines={1}>
            {topic.description}
          </Text>
        ) : null}
        <Text variant="subhead" tone="tertiary" style={{ fontSize: 13 }}>
          {meta}
        </Text>
      </View>
      <Chevron />
    </Pressable>
  );
}

/**
 * The organizers' announcements, pinned above the topics: an `accentTint`
 * card with a filled megaphone tile, the latest announcement as its preview,
 * and how many there are.
 */
function OrganizerRow({
  latest,
  count,
  newCount,
  onPress,
}: {
  latest: string;
  count: number;
  /** Announcements this phone has not listed yet. */
  newCount: number;
  onPress: () => void;
}) {
  const colors = useTheme();
  const fresh = newLabel(newCount);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Pinned. From the organizers. ${latest}. ${count} ${count === 1 ? 'announcement' : 'announcements'}${fresh ? `, ${fresh}` : ''}`}
      style={({ pressed }) => ({
        marginHorizontal: Layout.cardGutter,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 12,
        borderRadius: Radius.lg,
        backgroundColor: colors.accentTint,
        opacity: pressed ? 0.8 : 1,
      })}>
      <View
        style={{
          width: 36,
          height: 36,
          borderRadius: 10,
          backgroundColor: colors.accent,
          alignItems: 'center',
          justifyContent: 'center',
        }}
        {...DECORATIVE}>
        <Icon name="megaphone" size={18} color={colors.onAccent} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="heading" style={{ fontSize: 15, lineHeight: 20 }}>
          From the organizers
        </Text>
        <Text variant="subhead" tone="secondary" numberOfLines={1}>
          {latest}
        </Text>
      </View>
      {fresh ? (
        <Text variant="subhead" tone="tint" style={{ fontWeight: '600' }}>
          {fresh}
        </Text>
      ) : null}
      <Chevron />
    </Pressable>
  );
}

/** Whova's "Sort by" dropdown, as a sheet — a menu anchored to a link is not a thing React Native gives you. */
function SortSheet({
  visible,
  value,
  onClose,
  onSelect,
}: {
  visible: boolean;
  value: SortId;
  onClose: () => void;
  onSelect: (next: SortId) => void;
}) {
  const colors = useTheme();

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      backdropLabel="Close sort options"
      testID="community-sort-sheet"
      style={{ paddingBottom: Spacing.lg }}>
      <Text
        variant="label"
        tone="secondary"
        accessibilityRole="header"
        style={{ paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm }}>
        Sort by
      </Text>
      {SORTS.map((option) => (
        <Pressable
          key={option.id}
          onPress={() => onSelect(option.id)}
          accessibilityRole="menuitem"
          accessibilityLabel={option.label}
          accessibilityState={{ selected: option.id === value }}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: Spacing.sm,
            paddingHorizontal: Spacing.md,
            paddingVertical: Spacing.sm + Spacing.xs,
            minHeight: HIT_TARGET,
            backgroundColor: pressed ? colors.surfacePressed : 'transparent',
          })}>
          <Text tone={option.id === value ? 'tint' : 'primary'}>{option.label}</Text>
          {option.id === value ? (
            <Icon name="checkmark.circle.fill" size={20} color={colors.tint} />
          ) : null}
        </Pressable>
      ))}
    </BottomSheet>
  );
}

/** Milliseconds, tolerating a `serverTimestamp()` that has not resolved yet. */
function millis(t: Timestamp | undefined): number {
  return t?.toMillis?.() ?? 0;
}

/**
 * "3 months ago". Deliberately not `date-fns`: nothing else in the app imports
 * it, Metro does not tree-shake, and this is nine lines of arithmetic against
 * about 20 KB of bundle.
 *
 * A pending `serverTimestamp()` reads as "just now" rather than "56 years ago",
 * which is what a zero epoch would give between the local write and the server's
 * acknowledgement.
 */
export function relative(t: Timestamp | undefined): string {
  return relativeMs(millis(t));
}

/** `relative` for a time already in milliseconds; 0 reads as "just now". */
export function relativeMs(ms: number): string {
  if (!ms) return 'just now';
  const seconds = Math.max(0, (Date.now() - ms) / 1000);
  const units: [number, string][] = [
    [60, 'second'],
    [60, 'minute'],
    [24, 'hour'],
    [7, 'day'],
    [4.35, 'week'],
    [12, 'month'],
  ];
  let value = seconds;
  for (const [size, name] of units) {
    if (value < size) {
      const n = Math.max(1, Math.floor(value));
      return `${n} ${name}${n === 1 ? '' : 's'} ago`;
    }
    value /= size;
  }
  const years = Math.max(1, Math.floor(value));
  return `${years} year${years === 1 ? '' : 's'} ago`;
}
