import { useMemo, useRef, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  TextInput,
  View,
} from 'react-native';
import Animated from 'react-native-reanimated';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { WORD_FILTER_MESSAGE, findBlockedWord, type Timestamp } from '@kgc/shared';

import { DECORATIVE, webSlop } from '@/components/a11y';
import { Avatar } from '@/components/avatar';
import { BottomSheet } from '@/components/bottom-sheet';
import { DataError, DataErrorBanner } from '@/components/data-error';
import { DismissKeyboard } from '@/components/dismiss-keyboard';
import { EmptyState } from '@/components/empty-state';
import { SkeletonBlock, SkeletonScreen } from '@/components/skeleton';
import { DropdownFilter } from '@/components/dropdown-filter';
import { FilterChip } from '@/components/filter-chip';
import { Chevron, Icon, type IconName } from '@/components/icon';
import { Text } from '@/components/text';
import { RoundIconButton } from '@/components/round-button';
import { SAMPLE_NOTE, TabHeader } from '@/components/tab-header';
import { FIXTURE_COMMUNITY_PEOPLE } from '@/data/demo/community';
import { isFixtureId } from '@/data/demo/ids';
import { useCollapsingTitle } from '@/hooks/use-collapsing-title';
import { usePullToRefresh } from '@/hooks/use-pull-to-refresh';
import { HAIRLINE, HIT_TARGET, Layout, Radius, Spacing } from '@/constants/theme';
import { useAndroidKeyboardInset } from '@/hooks/use-android-keyboard-inset';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { useAppAccess } from '@/lib/data/app-access';
import { useAnnouncements } from '@/lib/data/announcements';
import { useAnnouncementsSeen } from '@/lib/data/announcements-seen';
import { countNew, newLabel } from '@/lib/data/announcements-seen-core';
import { useBlocked } from '@/lib/data/safety';
import { useDirectory, type DirectoryEntry } from '@/lib/data/directory';
import {
  CATEGORIES,
  categoryLabel,
  createPost,
  useCommunityPosts,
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
/** The same, for the composer's Cancel and Post, which are drawn at 22pt. */
const SHEET_ACTION_SLOP = { top: 12, bottom: 12, left: 12, right: 12 };
/** `PAGE_SIZE` in lib/data/community.ts: how many posts one board listener holds. */
const BOARD_PAGE = 50;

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

/**
 * The community board.
 *
 * Whova's Community tab is a list of topic rows: a coloured category square, a
 * pin on the boards the organizers run, a title, one line of the newest content
 * in it, and a metadata line of counts. This reproduces that shape over the data
 * this app actually has — one row per post, decorated by its category.
 *
 * ## What is deliberately not here
 *
 * **Whova's four filter chips** are All / Following / From organizers / New.
 * Three of them need state this app does not store: there is no post-follow
 * collection, no author role on a post, and nothing recording what you have
 * already read. The filter here is the six real categories instead, which is
 * what `useCommunityPosts` can actually filter on. It is a "Topics" dropdown
 * with a post count per category (T491): the sideways chip row it replaced hid
 * most categories off the right edge and the owner found it hard to scroll.
 *
 * **The "⊕ Follow" pill** at the right of every Whova row is absent for the same
 * reason. `components/follow-button.tsx` exists and is ready, but nothing in the
 * data model can answer "am I following this?" — a pill that toggled local state
 * and forgot it on the next render is worse than no pill, because it silently
 * promises notifications that will never arrive.
 *
 * **"(N New)" in red** needs a per-attendee last-read marker. Same story.
 *
 * Categories are fixed rather than free-form, which is what keeps a board of
 * this size navigable — "ride share" and "travel" as separate user-invented
 * topics is how these turn into noise by day two.
 */
export default function CommunityScreen() {
  const collapse = useCollapsingTitle();
  const colors = useTheme();
  const router = useRouter();
  const { user, profile } = useAuth();
  const { messagingEnabled, writesOpen } = useAppAccess();
  /** Ticked categories in the Topics dropdown. Empty means all of them. */
  const [topics, setTopics] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortId>('newest');
  const [sorting, setSorting] = useState(false);
  const [composing, setComposing] = useState(false);
  const listRef = useRef<FlatList<Post>>(null);

  /*
   * Topics is multi-select, and `useCommunityPosts` filters one category on
   * the server. So:
   *
   * - One topic ticked keeps the server query, which reaches that category's
   *   newest 50 even when they are older than the board's newest 50.
   * - None or several ticked read the whole board (newest 50) and filter here.
   *
   * The whole-board listener also always runs, because it is where the counts
   * in the dropdown come from. With nothing or several ticked the two hooks ask
   * the same query, and the Firestore SDK shares one listener between them.
   */
  const single = topics.length === 1 ? topics[0] : null;
  const board = useCommunityPosts(null);
  const picked = useCommunityPosts(single);
  const { posts: allPosts, loading, error, retry } = single ? picked : board;
  // Posts by people I blocked are left out before anything counts or sorts them.
  const { blocked } = useBlocked();
  const posts = useMemo(() => {
    if (!allPosts) return allPosts;
    const shown = allPosts.filter((p) => !blocked.has(p.authorId));
    return topics.length > 1 ? shown.filter((p) => topics.includes(p.category)) : shown;
  }, [allPosts, blocked, topics]);

  const topicOptions = useMemo(() => {
    const tally = new Map<string, number>();
    for (const p of board.posts ?? []) {
      if (!blocked.has(p.authorId)) tally.set(p.category, (tally.get(p.category) ?? 0) + 1);
    }
    return CATEGORIES.map((c) => ({
      id: c.id,
      label: c.label,
      count: board.posts ? (tally.get(c.id) ?? 0) : undefined,
    }));
  }, [board.posts, blocked]);
  // The board listener is capped (PAGE_SIZE in lib/data/community.ts), so once
  // it is full the counts describe the newest topics, not every topic.
  const countsSubtitle =
    (board.posts?.length ?? 0) >= BOARD_PAGE ? `Counts cover the latest ${BOARD_PAGE} topics` : undefined;
  const replyCounts = useReplyCounts(posts);
  // Who wrote each topic, from the same projection People reads (T496): a face
  // next to a question is how you find the person later. Someone hidden from
  // the directory has no entry and stays unnamed, as on the post itself.
  const { people } = useDirectory();
  const authors = useMemo(() => {
    const map = new Map<string, DirectoryEntry>();
    for (const p of people ?? []) map.set(p.uid, p);
    // Sample topics are written by sample people, who keep their names and
    // photos even when the directory shows real people (T503).
    for (const p of FIXTURE_COMMUNITY_PEOPLE) if (!map.has(p.uid)) map.set(p.uid, p);
    return map;
  }, [people]);
  // Two aggregations per post rather than one. That is the price of two frozen
  // counters, and it is bounded by `PAGE_SIZE`; it comes back to a single field
  // read each the day the triggers deploy.
  const { counts: likeCounts } = useReactionCounts(posts);
  const {
    announcements,
    error: announcementsError,
    retry: retryAnnouncements,
  } = useAnnouncements();
  const { seenUpTo } = useAnnouncementsSeen(user?.uid);
  // Both board listeners: the whole board also feeds the Topics counts.
  const { refreshControl } = usePullToRefresh([board.retry, picked.retry, retryAnnouncements]);
  // Undefined while the stored mark loads: no count rather than a flash of one.
  const newCount =
    seenUpTo === undefined
      ? 0
      : countNew(announcements.map((a) => a.createdAt?.toMillis?.() ?? null), seenUpTo);

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const compare = SORTS.find((s) => s.id === sort)!.compare;
    // Real topics stay above the sample ones whatever the order (T503).
    const sampleLast = (a: Post, b: Post) => Number(isFixtureId(a.id)) - Number(isFixtureId(b.id));
    return (posts ?? [])
      .filter((p) => !needle || p.title.toLowerCase().includes(needle))
      .sort((a, b) => sampleLast(a, b) || compare(a, b, replyCounts, likeCounts));
  }, [posts, search, sort, replyCounts, likeCounts]);

  const sortLabel = SORTS.find((s) => s.id === sort)!.label;

  // Changing the filter, the query or the order changes what the list *is*; a
  // retained scroll offset then opens it halfway down a different board.
  const toTop = () => listRef.current?.scrollToOffset({ offset: 0, animated: false });

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <TabHeader
        collapse={collapse}
        title="Community"
        note={board.hasSample ? SAMPLE_NOTE : undefined}
        trailing={
          user && writesOpen ? (
            <RoundIconButton
              icon="plus"
              variant="accent"
              label="New topic"
              onPress={() => setComposing(true)}
            />
          ) : null
        }
        search={{
          value: search,
          onChangeText: (next) => {
            setSearch(next);
            toTop();
          },
          placeholder: 'Search topics',
        }}>
        <View
          style={{
            flexDirection: 'row',
            paddingHorizontal: Layout.cardGutter,
            paddingTop: 12,
          }}>
          <DropdownFilter
            testID="community-topics"
            options={topicOptions}
            selected={topics}
            onChange={(next) => {
              setTopics(next);
              toTop();
            }}
            allLabel="All topics"
            noun="Topics"
            title="Topics"
            subtitle={countsSubtitle}
            countNoun={['topic', 'topics']}
          />
        </View>
      </TabHeader>

      <Animated.FlatList
        {...collapse.scrollProps}
        ref={listRef}
        data={visible}
        refreshControl={refreshControl}
        // The tab bar floats over the screen on iOS 26+, and iOS only insets
        // the first scroll view it finds, which here is not this one.
        contentInsetAdjustmentBehavior="automatic"
        keyExtractor={(p) => p.id}
        contentContainerStyle={{ flexGrow: 1, paddingBottom: Spacing.xxl }}
        ListHeaderComponent={
          <View style={{ gap: 12, paddingTop: 8 }}>
            {announcementsError && !error ? (
              // A refused read of announcements must not silently remove the
              // entrance to the board organizers publish room changes on.
              <DataErrorBanner
                error={announcementsError}
                subject="organizer announcements"
                onRetry={retryAnnouncements}
              />
            ) : !topics.length && !search.trim() && announcements.length ? (
              // The one pinned board: the organizers' announcements.
              <OrganizerRow
                latest={announcements[0].title}
                count={announcements.length}
                newCount={newCount}
                onPress={() => router.push('/community/announcements')}
              />
            ) : null}
            {/* How many topics, and the sort, which opens a sheet. */}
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
                  : `${visible.length} ${visible.length === 1 ? 'topic' : 'topics'}`}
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
          <TopicCard
            category={categoryLabel(item.category)}
            caption={`Posted ${relative(item.createdAt)}`}
            author={item.authorId === user?.uid ? undefined : authors.get(item.authorId)}
            title={item.title}
            preview={item.body}
            replies={replyCounts?.[item.id]}
            likes={likeCounts?.[item.id]}
            onPress={() => router.push({ pathname: '/community/[id]', params: { id: item.id } })}
          />
        )}
        ListEmptyComponent={
          // Before this branch existed, a refused read of the board rendered
          // "No topics yet — start a meet-up, ask a question, or offer a ride
          // from the tram": an invitation to be the first to post to a board that
          // already had fifty topics on it.
          error ? (
            <DataError error={error} subject="the community board" onRetry={retry} />
          ) : loading ? (
            // Was `null`: a blank body for as long as the read took, with no
            // spinner, no rows and — once the count above stopped lying — nothing
            // on the screen at all. The board can sit here well past the SDK's
            // ten-second offline threshold, and `SkeletonScreen` is what every
            // other screen in this app uses to say so out loud.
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
              // A query the attendee typed is its own answer. An empty board —
              // whole or filtered to one category — is the app-wide phrase for a
              // collection nobody has written to, matching the dashboard.
              title={search.trim() ? 'No matching topics' : 'Not inputted yet'}
              message={
                search.trim()
                  ? 'Try another word.'
                  : topics.length
                    ? topics.length === 1
                      ? 'No topics in this category.'
                      : 'No topics in these categories.'
                    : undefined
              }
            />
          )
        }
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      />

      {/* Whova's blue CTA, pinned above the tab bar. Its left-hand trophy square
          opens a gamification leaderboard that does not exist here.

          Gone once the event goes read-only: the rules refuse the post, and a
          composer that collects a topic nobody can publish is worse than no
          button. The board itself stays readable. */}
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

      <Composer
        visible={composing}
        onClose={() => setComposing(false)}
        onSubmit={async (title, body, cat) => {
          if (!user) return 'Sign in again to post.';
          if (findBlockedWord(title) || findBlockedWord(body)) return WORD_FILTER_MESSAGE;
          const result = await createPost({ authorId: user.uid, category: cat, title, body });
          if (!result.ok) return 'Could not post. Check your connection.';
          setComposing(false);
          return null;
        }}
      />
    </View>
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

/**
 * One topic as its own card: the category in teal, the title, two lines of
 * the body, when it was posted, and the reply and like counts. A like count of
 * zero is left out rather than drawn as "0".
 */
function TopicCard({
  category,
  caption,
  title,
  preview,
  replies,
  likes,
  onPress,
  author,
}: {
  category: string;
  caption: string;
  /** The listed author, for the byline's avatar and name. */
  author?: DirectoryEntry;
  title: string;
  preview?: string;
  replies?: number;
  likes?: number;
  onPress: () => void;
}) {
  const colors = useTheme();
  const replyText = replyLabel(replies);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={[
        category,
        title,
        preview,
        author?.name,
        caption,
        replyText,
        likes ? `${likes} ${likes === 1 ? 'reaction' : 'reactions'}` : null,
      ]
        .filter(Boolean)
        .join('. ')}
      style={({ pressed }) => ({
        marginHorizontal: Layout.cardGutter,
        padding: 16,
        gap: 8,
        borderRadius: Radius.lg,
        borderWidth: HAIRLINE,
        borderColor: colors.hairline,
        backgroundColor: pressed ? colors.surfacePressed : colors.surface,
      })}>
      <Text variant="label" tone="teal">
        {category}
      </Text>
      <Text variant="heading" numberOfLines={3}>
        {title}
      </Text>
      {preview ? (
        <Text variant="callout" tone="secondary" numberOfLines={2} style={{ fontSize: 14 }}>
          {preview}
        </Text>
      ) : null}
      {author ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Avatar
            name={author.name}
            photoURL={author.photoURL}
            company={author.company}
            seed={author.uid}
            interests={author.interests}
            size={24}
          />
          <Text variant="subhead" tone="tertiary" numberOfLines={1} style={{ flexShrink: 1 }}>
            {author.name} · {caption}
          </Text>
        </View>
      ) : (
        <Text variant="subhead" tone="tertiary">
          {caption}
        </Text>
      )}
      {replyText || likes ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          {replyText ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <Icon name="bubble.left" size={15} weight="regular" color={colors.textTertiary} />
              <Text variant="subhead" tone="tertiary">
                {replyText}
              </Text>
            </View>
          ) : null}
          {likes ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <Icon name="heart" size={15} weight="regular" color={colors.textTertiary} />
              <Text variant="subhead" tone="tertiary">
                {likes}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}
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

function Composer({
  visible,
  onClose,
  onSubmit,
}: {
  visible: boolean;
  onClose: () => void;
  /** Resolves to a message to show when the post was not made, or null. */
  onSubmit: (title: string, body: string, category: string) => Promise<string | null>;
}) {
  const colors = useTheme();
  const [problem, setProblem] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [category, setCategory] = useState<string>(CATEGORIES[0].id);
  const [busy, setBusy] = useState(false);
  const insets = useSafeAreaInsets();
  const keyboard = useAndroidKeyboardInset();
  const android = Platform.OS === 'android';

  const field = {
    backgroundColor: colors.surface,
    borderRadius: Radius.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 17,
    color: colors.text,
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      // A drag down closes it, as on any iOS sheet; RN keeps a page sheet in
      // place unless asked. Closing is Cancel, which keeps the draft, so
      // nothing typed is lost. Held while a post is on its way.
      allowSwipeDismissal={!busy}
      onRequestClose={onClose}>
      {/*
        Without this the keyboard covers the bottom of the body box on iOS.
        On Android the sheet is full screen and edge-to-edge, so it pads by
        the status bar (the Cancel / Post row sat under it and Post could not
        be tapped, T465), by the navigation bar, and by the keyboard, which
        Android does not resize the window for. On iOS a page sheet starts
        below the status bar on its own.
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
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{ flex: 1, backgroundColor: colors.background, padding: Spacing.md, gap: Spacing.md }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Cancel"
              hitSlop={12}
              style={{ justifyContent: 'center', ...webSlop({}, SHEET_ACTION_SLOP) }}>
              <Text tone="tint">Cancel</Text>
            </Pressable>
            <Text variant="heading">New topic</Text>
            <Pressable
              disabled={busy || !title.trim() || !body.trim()}
              onPress={async () => {
                setBusy(true);
                try {
                  const refused = await onSubmit(title.trim(), body.trim(), category);
                  setProblem(refused);
                  if (!refused) {
                    setTitle('');
                    setBody('');
                  }
                } finally {
                  setBusy(false);
                }
              }}
              accessibilityRole="button"
              accessibilityLabel="Post topic"
              accessibilityState={{ disabled: busy || !title.trim() || !body.trim() }}
              hitSlop={12}
              style={{ justifyContent: 'center', ...webSlop({}, SHEET_ACTION_SLOP) }}>
              <Text tone="tint" style={{ opacity: title.trim() && body.trim() ? 1 : 0.4 }}>
                Post
              </Text>
            </Pressable>
          </View>

          {/* The post's category: a picker, not a filter. It wraps rather than
              scrolling sideways so all six are on screen at once (T491).
              `flexShrink: 0` keeps it at its own height when the keyboard takes
              the space back. */}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', flexShrink: 0, gap: Spacing.sm }}>
            {CATEGORIES.map((c) => (
              <FilterChip
                key={c.id}
                label={c.label}
                selected={category === c.id}
                onPress={() => setCategory(c.id)}
              />
            ))}
          </View>

          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="Title"
            placeholderTextColor={colors.textTertiary}
            style={field}
            accessibilityLabel="Post title"
            maxLength={120}
          />
          <TextInput
            value={body}
            onChangeText={setBody}
            placeholder="Say a bit more…"
            placeholderTextColor={colors.textTertiary}
            // Capped, so a long post scrolls inside the box instead of growing
            // it off the bottom of the sheet.
            style={[field, { minHeight: 140, maxHeight: 240, textAlignVertical: 'top' }]}
            multiline
            accessibilityLabel="Post body"
            maxLength={2000}
          />
          {problem ? (
            <Text variant="subhead" tone="danger" accessibilityLiveRegion="polite">
              {problem}
            </Text>
          ) : null}
        </KeyboardAvoidingView>
      </View>
      </DismissKeyboard>
    </Modal>
  );
}

/**
 * `undefined` means the count has not arrived yet, and renders as nothing at all.
 * The previous version took a plain number and said "No replies yet" for zero —
 * which, because the number was always zero, appeared on every post on the board
 * including ones with replies visible the moment you tapped in.
 */
function replyLabel(count: number | undefined): string | null {
  if (count === undefined) return null;
  if (!count) return 'No replies yet';
  return `${count} ${count === 1 ? 'reply' : 'replies'}`;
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
  const ms = millis(t);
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
