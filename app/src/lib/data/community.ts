import { useMemo } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromCache,
  increment,
  limit,
  limitToLast,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';

import {
  COLLECTIONS,
  EVENT_ID,
  SUBCOLLECTIONS,
  TOPICS_PER_DAY,
  mergeTopics,
  topicKey,
  nextTopicQuota,
  normaliseTopicTitle,
  replyIsVisible,
  topicTitleProblem,
  utcDayIndex,
  type CommunityPostDoc,
  type CommunityReplyDoc,
  type CommunityTopicDoc,
  type TopicRecord,
  type WithId,
} from '@kgc/shared';

import {
  FIXTURE_COMMUNITY_POSTS,
  FIXTURE_COMMUNITY_TOPICS,
  FIXTURE_COMMUNITY_REACTIONS,
  FIXTURE_COMMUNITY_REPLIES,
} from '@/data/demo/community';
import { isFixtureId } from '@/data/demo/ids';
import { getDb } from '@/lib/firebase/client';
import { useSourceModes } from '@/lib/data/app-content';
import { chooseCommunity } from '@/lib/data/fixture-fallback-core';
import { useCollection } from '@/lib/data/use-collection';
import { useDocument } from '@/lib/data/use-document';
import { useSubcollectionCounts, type CountsResult } from '@/lib/data/counts';
import { reactionToggle, type RawReaction } from '@/lib/data/reaction-core';
import { runWrite, type WriteResult } from '@/lib/data/write';
import { updateSampleLocal, useSampleLocal } from '@/lib/data/sample-local';
import {
  LOCAL_POST_PREFIX,
  addSampleReply,
  removeSampleTopic,
  samplePostDocs,
  sampleTopicRecords,
  sampleReactionDocs,
  sampleReplyDocs,
  sampleTargetKey,
  toggleSampleReaction,
} from '@/lib/data/sample-local-core';
import { notePoints } from '@/lib/engagement/points-events';

/**
 * A post as the board draws it. `pending` is true while a post written on
 * this phone has not reached the server yet (T541): the card is the same
 * card, with "Sending" where the time goes.
 */
export type Post = WithId<CommunityPostDoc> & { pending?: boolean };
/** A reply; `pending` as on `Post`, while it is on its way to the server (T541). */
export type Reply = WithId<CommunityReplyDoc> & { pending?: boolean };

/**
 * The topic a post is filed under, or undefined for a post with no topic
 * (T541). A post under an old category id, or a topic that has since been
 * hidden or deleted, reads as a post with no topic rather than as a raw id.
 */
export function topicOfPost(post: Pick<Post, 'category'>, byId: ReadonlyMap<string, TopicRecord>): TopicRecord | undefined {
  return post.category ? byId.get(post.category) : undefined;
}

/**
 * How much of the board one listener carries.
 *
 * The board grows all week and a listener with no bound re-reads every post on
 * every change, on every device. Fifty is more than fits on a phone screen.
 *
 * TODO: a cap is not pagination. Reaching the end of the list needs a
 * `startAfter` cursor before the board outgrows one page — until then the
 * oldest posts are simply unreachable.
 */
const PAGE_SIZE = 50;

/**
 * The board, newest first: one topic's posts, several topics' (an `in` query,
 * same index as one), or every post with `null`.
 */
export function useCommunityPosts(category: string | readonly string[] | null) {
  const categories = category === null ? null : typeof category === 'string' ? [category] : [...category];
  const categoryKey = categories?.join('|') ?? null;
  const modes = useSourceModes();
  const local = useSampleLocal();
  const { data, error, loading, status, retry } = useCollection<Post>(
    () => {
      const base = [
        where('eventId', '==', EVENT_ID),
        where('status', '==', 'visible'),
      ];
      return categories
        ? query(
            collection(getDb(), COLLECTIONS.communityPosts),
            ...base,
            categories.length === 1 ? where('category', '==', categories[0]) : where('category', 'in', categories),
            orderBy('createdAt', 'desc'),
            limit(PAGE_SIZE),
          )
        : query(
            collection(getDb(), COLLECTIONS.communityPosts),
            ...base,
            orderBy('createdAt', 'desc'),
            limit(PAGE_SIZE),
          );
    },
    [categoryKey],
    (id, d, meta) => ({ id, ...d, ...(meta.pending ? { pending: true } : {}) }) as Post,
    undefined,
    { pendingWrites: true },
  );
  /*
   * The sample board (T503, T503b). Real posts always show, newest first, with
   * the read-only sample topics below them in `sample` and `auto`; `real`
   * shows only Firestore. In `sample` mode the sample covers a slow or failed
   * read, so the board shows it instead of a spinner or an error.
   */
  const mode = modes.community;
  const chosen = useMemo(() => {
    // My posts in topics I made on this phone in sample mode (T541) sit with
    // the sample, newest first.
    const sample = [...samplePostDocs(local.state, local.uid, EVENT_ID), ...FIXTURE_COMMUNITY_POSTS];
    return chooseCommunity(
      mode,
      data,
      status,
      categories ? sample.filter((p) => categories.includes(p.category)) : sample,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `categoryKey` stands for `categories`
  }, [mode, data, status, categoryKey, local.state, local.uid]);
  const sampleCovers = mode === 'sample';
  return {
    posts: chosen.data as Post[] | null,
    /** True when sample topics are on the board, for the "Sample content" note. */
    hasSample: chosen.hasSample,
    /**
     * True when this is every visible post rather than the newest page, so
     * counting it is exact. A topic's own `postCount` never goes down.
     */
    complete: categories === null && status === 'ready' && data !== null && data.length < PAGE_SIZE,
    error: sampleCovers ? null : error,
    loading: sampleCovers ? false : loading,
    retry,
  };
}

/**
 * One topic, live, or the bundled one for a `demo-` id. A sample id never
 * opens a Firestore listener.
 */
export function useCommunityPost(id: string | undefined) {
  const sample = isFixtureId(id);
  const local = useSampleLocal();
  const live = useDocument<Post>(
    () => (id && !sample ? doc(getDb(), COLLECTIONS.communityPosts, id) : null),
    [id, sample],
    (docId, d) => ({ id: docId, ...d }) as Post,
  );
  if (sample) {
    const post =
      (id?.startsWith(LOCAL_POST_PREFIX)
        ? samplePostDocs(local.state, local.uid, EVENT_ID).find((p) => p.id === id)
        : FIXTURE_COMMUNITY_POSTS.find((p) => p.id === id)) ?? null;
    return { data: post, status: 'ready' as const, error: null, retry: live.retry, isSample: true };
  }
  return { data: live.data, status: live.status, error: live.error, retry: live.retry, isSample: false };
}

/** Sample topics carry their counts with them; only real ids are counted on the server. */
function splitIds(posts: Post[] | null): { real: string[] | null; sample: Post[] } {
  if (!posts) return { real: null, sample: [] };
  return {
    real: posts.filter((p) => !isFixtureId(p.id)).map((p) => p.id),
    sample: posts.filter((p) => isFixtureId(p.id)),
  };
}

function withSampleCounts(
  server: Record<string, number> | null,
  realIds: string[] | null,
  sample: Post[],
  countOf: (p: Post) => number,
): Record<string, number> | null {
  if (realIds === null) return null;
  const local = Object.fromEntries(sample.map((p) => [p.id, countOf(p)]));
  if (realIds.length === 0) return local;
  return server ? { ...server, ...local } : null;
}

/**
 * Live reply counts for a page of the board, counted on the server.
 *
 * `replyCount` on the post document is the field this *should* read, and one day
 * will: a Cloud Function trigger owns it, the rules forbid any client from
 * writing it, and the seed sets it to zero. But there are no Cloud Functions —
 * the project is on the Spark plan — so nothing has ever incremented it, and the
 * board therefore told every attendee "No replies yet" on posts with replies
 * sitting right underneath. That is worse than showing no count at all, because
 * it is a specific claim and it is false.
 *
 * The counting itself, and why an outstanding count must not overwrite a local
 * one, is in `useSubcollectionCounts`. Counts arrive after the posts do, so the
 * return value distinguishes "not counted yet" (`null`) from "counted, and it is
 * zero"; the board must not render a confident zero during the gap, which is the
 * same lie in a smaller window.
 *
 * No `adjust` is exposed: the board does not write replies, and the screen that
 * does write them does not show a count.
 */
export function useReplyCounts(posts: Post[] | null): Record<string, number> | null {
  const { real, sample } = splitIds(posts);
  const local = useSampleLocal();
  const server = useSubcollectionCounts(
    real && real.length ? real : null,
    (id) => [COLLECTIONS.communityPosts, id, SUBCOLLECTIONS.replies],
    [],
    // A count is a query, and the rules refuse an unfiltered one on replies.
    // Counting the visible ones is also the number the board should print.
    (c) => query(c, where('status', '==', 'visible')),
  ).counts;
  return withSampleCounts(server, real, sample, (p) =>
    (FIXTURE_COMMUNITY_REPLIES[p.id]?.length ?? 0) + (local.state.replies[p.id]?.length ?? 0),
  );
}

/**
 * The same treatment for reactions, which had none.
 *
 * `reactionCount` is frozen for exactly the same reason `replyCount` was, and it
 * was rendered in two places and sorted by in a third: `👍 0` on the post screen
 * however many people had reacted, an "N Likes" label on the board that could
 * never appear, and a "Most Liked" order that reordered nothing. The seed writes
 * no reactions at all, so the only way to see any of this is to react in the app
 * — which is also the only way anyone ever will.
 *
 * `adjust` matters more here than for replies, because reacting and reading the
 * number happen on the same screen: the thumb fills in from the reader's own
 * document while the number is still a round trip away.
 */
export function useReactionCounts(posts: Post[] | null): CountsResult {
  const { real, sample } = splitIds(posts);
  const local = useSampleLocal();
  const server = useSubcollectionCounts(real && real.length ? real : null, (id) => [
    COLLECTIONS.communityPosts,
    id,
    SUBCOLLECTIONS.reactions,
  ]);
  return {
    counts: withSampleCounts(server.counts, real, sample, (p) =>
        (FIXTURE_COMMUNITY_REACTIONS[p.id]?.length ?? 0) + (local.state.reactions[p.id]?.length ?? 0),
    ),
    adjust: server.adjust,
  };
}

/**
 * A post's replies.
 *
 * An object rather than a bare array, for the same reason `useReplyCounts`
 * returns `null` rather than zero: "0 REPLIES" under a post with eleven of them
 * is a specific claim, and it is false.
 */
export function useReplies(postId: string | undefined) {
  const sample = isFixtureId(postId);
  const local = useSampleLocal();
  const { data, error, retry, status } = useCollection<Reply>(
    () =>
      sample || !postId
        ? null
        : query(
        collection(getDb(), COLLECTIONS.communityPosts, postId ?? '_', SUBCOLLECTIONS.replies),
        /*
         * This filter is not a courtesy — it is the only query the server will
         * answer. `firestore.rules` has a separate `allow list` on replies that
         * reads `resource.data.status`, and a query is measured against the
         * fields it constrains: name `status` and it passes, leave it out and
         * the whole query is refused. Hiding a reply is therefore enforced for
         * every reader, not only for this file.
         *
         * Two earlier versions were not. The rule read `status` with a default
         * of 'visible', which on a query returns the default whatever the
         * documents say, so any client that skipped this line read every
         * hidden reply. Do not replace this with a filter applied after the
         * fetch; there would be nothing to fetch.
         */
        where('status', '==', 'visible'),
        orderBy('createdAt', 'asc'),
        // The most recent page, still in reading order — see `PAGE_SIZE`.
        // ⚠️ `limitToLast` runs on the server as `createdAt` DESCENDING, so it
        // needs the (status ASC, createdAt DESC) composite. Without it every
        // topic said "Could not load the replies to this topic" (T539);
        // `index-coverage.test.ts` pins it.
        limitToLast(PAGE_SIZE),
      ),
    [postId, sample],
    (id, d, meta) => ({ id, ...d, ...(meta.pending ? { pending: true } : {}) }) as Reply,
    undefined,
    { pendingWrites: true },
  );
  if (sample) {
    // The bundle's replies, then mine from this phone (T509).
    const replies = [
      ...(FIXTURE_COMMUNITY_REPLIES[postId!] ?? []),
      ...sampleReplyDocs(local.state, postId!, local.uid),
    ];
    return { replies, loading: false, error: null, retry };
  }
  /**
   * Kept, although the query now does the same job on the server.
   *
   * Two filters rather than one because they fail differently: the query is
   * the one that is enforced, and this is the one that still holds if a future
   * edit loosens it. It costs a pass over at most `PAGE_SIZE` rows.
   *
   * ⚠️ One consequence of filtering in the query, stated plainly: a reply
   * written before `status` existed cannot appear on the board, because
   * Firestore has no way to ask for a field that is absent. Every reply the
   * seed writes and every reply `addReply` writes carries `status: 'visible'`,
   * the rules now refuse a create without it, and
   * `scripts/ops/backfill-reply-status.ts` fills in anything older. That set is
   * empty in this database; it would not be in one restored from an old backup,
   * which is what the script is for.
   */
  const replies = (data ?? []).filter(replyIsVisible);
  // Not loaded yet is not "0 replies" (T574).
  return { replies, loading: data === null && status === 'loading', error, retry };
}

/**
 * What a write path returns for a sample (`demo-`) post that it cannot keep on
 * the phone, without touching Firestore (T503). Since T509 a reply and a
 * reaction on a sample post are stored on this phone (`sample-local.ts`); an
 * edit, a report or anything else still stops here, so a sample id can never be
 * written to Firestore however a screen is wired.
 */
export const SAMPLE_REFUSED: WriteResult = Object.freeze({
  ok: false,
  error: new Error('Sample posts are read-only.'),
}) as WriteResult;

/** Where a new post goes: no topic, a topic that exists, or one this post creates. */
export type PostTopic =
  | { kind: 'none' }
  | { kind: 'existing'; topic: Pick<TopicRecord, 'id' | 'sample' | 'title'> }
  | { kind: 'new'; id: string; title: string };

/**
 * Where a post the person writes is really filed (T584).
 *
 * Whatever somebody creates goes to Firestore, where everyone sees it, in
 * every Community mode. Until T584 the `sample` mode (the default while
 * `settings/appContent` is unset, which it is on the live project) kept a new
 * topic, a post under a newly typed topic and a post in a sample topic on the
 * phone, so the team created topics and posts nobody else ever saw.
 *
 * A sample topic is bundled with the app (or was made on this phone by an
 * older build) and has no Firestore document, so a post filed in one starts
 * the real topic of the same name instead. `resolveTopicChoice` already
 * prefers a real topic of that name when one exists.
 */
export function realTopicFor(topic: PostTopic): PostTopic {
  if (topic.kind !== 'existing' || !topic.topic.sample) return topic;
  const title = normaliseTopicTitle(topic.topic.title);
  return { kind: 'new', id: topicKey(title), title };
}

/**
 * Files a post (T541: under a topic, or none).
 *
 * Returns as soon as the write is queued on this phone, with `done` for the
 * server's answer and `topicId`, the topic it is filed under ('' for none).
 * The board's listener shows the post at once, marked pending ("Sending"),
 * so the composer closes without waiting on the network; a refused write
 * disappears from the board and `done` says why.
 *
 * - An existing topic is moved in the same batch (`postCount`, `lastPostAt`,
 *   `lastPostId`): `firestore.rules` refuses the post without it, which is
 *   what lets a topic's creator be told whether it is empty.
 * - A new topic is created by the same batch, holding this post, with the
 *   caller's quota moved beside it (the daily limit). The quota is read first.
 * - A sample topic becomes a real one of the same name (`realTopicFor`).
 */
export function createPost(
  input: {
    authorId: string;
    title: string;
    body: string;
    /** Only set when there is a photo: an `undefined` value is refused by Firestore. */
    imageUrl?: string;
  },
  chosen: PostTopic,
): { done: Promise<WriteResult>; topicId: string } {
  const topic = realTopicFor(chosen);
  const db = getDb();
  const ref = doc(collection(db, COLLECTIONS.communityPosts));
  const category = topic.kind === 'existing' ? topic.topic.id : topic.kind === 'new' ? topic.id : '';
  const write = async () => {
    const batch = writeBatch(db);
    if (topic.kind === 'new') {
      const quotaRef = doc(db, COLLECTIONS.communityTopicQuota, input.authorId);
      const current = await readQuota(quotaRef);
      const next = nextTopicQuota(current, utcDayIndex(Date.now()), topic.id);
      if (!next) throw new TopicLimitError();
      batch.set(quotaRef, next);
      batch.set(doc(db, COLLECTIONS.communityTopics, topic.id), {
        eventId: EVENT_ID,
        title: topic.title,
        createdBy: input.authorId,
        status: 'visible',
        postCount: 1,
        lastPostAt: serverTimestamp(),
        lastPostId: ref.id,
        createdAt: serverTimestamp(),
      });
    } else if (topic.kind === 'existing') {
      batch.update(doc(db, COLLECTIONS.communityTopics, topic.topic.id), {
        postCount: increment(1),
        lastPostAt: serverTimestamp(),
        lastPostId: ref.id,
      });
    }
    // `replyCount` and `reactionCount` start at zero and are never written
    // again from a client: a Cloud Function trigger owns them, and the rules
    // reject a create that arrives pre-counted.
    batch.set(ref, {
      ...input,
      category,
      eventId: EVENT_ID,
      status: 'visible',
      replyCount: 0,
      reactionCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  };
  return { done: runWrite('create post', write), topicId: category };
}

/** Thrown when the quota is already full; `topicWriteProblem` words it. */
export class TopicLimitError extends Error {
  constructor() {
    super('topic-limit');
  }
}

/** A sentence for a refused topic or post write. */
export function topicWriteProblem(result: WriteResult): string {
  if (result.error instanceof TopicLimitError) {
    return `You can start ${TOPICS_PER_DAY} topics a day. Pick an existing topic or try again tomorrow.`;
  }
  return 'Could not post. Check your connection.';
}

/** The quota as the server last said, or the cache when offline, or none. */
async function readQuota(ref: ReturnType<typeof doc>) {
  try {
    return (await getDoc(ref)).data() ?? null;
  } catch {
    try {
      return (await getDocFromCache(ref)).data() ?? null;
    } catch {
      return null;
    }
  }
}

function millisOf(t: { toMillis?: () => number } | undefined): number {
  return t?.toMillis?.() ?? 0;
}

function topicRecord(id: string, d: Partial<CommunityTopicDoc>, sample = false): TopicRecord {
  return {
    id,
    title: typeof d.title === 'string' ? d.title : id,
    ...(typeof d.description === 'string' && d.description ? { description: d.description } : {}),
    ...(typeof d.createdBy === 'string' ? { createdBy: d.createdBy } : {}),
    status: d.status === 'hidden' || d.status === 'removed' ? d.status : 'visible',
    pinned: d.pinned === true,
    createdAt: millisOf(d.createdAt),
    lastPostAt: millisOf(d.lastPostAt),
    postCount: typeof d.postCount === 'number' ? d.postCount : 0,
    ...(sample ? { sample: true } : {}),
  };
}

/**
 * The board's topics (T541): every visible topic in Firestore and, unless
 * Community is on `real`, the sample board's topics and any I made on this
 * phone in sample mode. One per name (`mergeTopics`).
 *
 * `ready` is false until the read has answered, so a screen that resolves
 * post topics does not draw them as topicless during the gap.
 */
export function useCommunityTopics() {
  const modes = useSourceModes();
  const local = useSampleLocal();
  const visible = useCollection<TopicRecord>(
    () =>
      query(
        collection(getDb(), COLLECTIONS.communityTopics),
        where('eventId', '==', EVENT_ID),
        where('status', '==', 'visible'),
      ),
    [],
    (id, d) => topicRecord(id, (d ?? {}) as Partial<CommunityTopicDoc>),
  );
  const mode = modes.community;
  const topics = useMemo(() => {
    const sample =
      mode === 'real'
        ? []
        : [
            ...sampleTopicRecords(local.state, local.uid),
            ...FIXTURE_COMMUNITY_TOPICS.map((t) => topicRecord(t.id, t, true)),
          ];
    return mergeTopics(visible.data ?? [], sample);
  }, [visible.data, mode, local.state, local.uid]);
  const byId = useMemo(() => new Map(topics.map((t) => [t.id, t])), [topics]);
  return {
    topics,
    byId,
    ready: visible.status !== 'loading' || mode === 'sample',
    error: mode === 'sample' ? null : visible.error,
    retry: visible.retry,
  };
}

/**
 * Starts a topic with no post yet (the New topic button, T541), written with
 * the caller's quota in one batch, so everyone sees it. Since T584 this is so
 * in every Community mode: a topic kept on one phone is a topic nobody else
 * can find. Resolves to the new id, or a sentence saying why not. The caller
 * has already checked the name against the topics it lists.
 */
export async function createTopic(input: {
  uid: string;
  title: string;
  description?: string;
}): Promise<{ id: string; problem: null } | { id: null; problem: string }> {
  const title = normaliseTopicTitle(input.title);
  const description = input.description?.trim() || undefined;
  const problem = topicTitleProblem(title);
  if (problem) return { id: null, problem };
  const db = getDb();
  const id = topicKey(title);
  const result = await runWrite('create topic', async () => {
    const quotaRef = doc(db, COLLECTIONS.communityTopicQuota, input.uid);
    const next = nextTopicQuota(await readQuota(quotaRef), utcDayIndex(Date.now()), id);
    if (!next) throw new TopicLimitError();
    const batch = writeBatch(db);
    batch.set(quotaRef, next);
    batch.set(doc(db, COLLECTIONS.communityTopics, id), {
      eventId: EVENT_ID,
      title,
      ...(description ? { description } : {}),
      createdBy: input.uid,
      status: 'visible',
      postCount: 0,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  });
  if (result.ok) return { id, problem: null };
  if (result.error instanceof TopicLimitError) {
    return { id: null, problem: `You can start ${TOPICS_PER_DAY} topics a day. Try again tomorrow.` };
  }
  return { id: null, problem: 'Could not create the topic. It may already exist, or check your connection.' };
}

/** Deletes my own empty topic. The rules refuse it once anyone has posted. */
export async function removeOwnTopic(uid: string, topic: TopicRecord): Promise<WriteResult> {
  if (topic.local) {
    await updateSampleLocal(uid, (st) => removeSampleTopic(st, topic.id));
    return { ok: true, error: null };
  }
  if (topic.sample || isFixtureId(topic.id)) return SAMPLE_REFUSED;
  return runWrite('remove topic', () => deleteDoc(doc(getDb(), COLLECTIONS.communityTopics, topic.id)));
}

/**
 * Editing your own post — which Whova does not allow, and which is one of the
 * most common complaints about it.
 */
export async function editPost(
  postId: string,
  patch: { title: string; body: string },
): Promise<WriteResult> {
  if (isFixtureId(postId)) return SAMPLE_REFUSED;
  return runWrite('edit post', () =>
    updateDoc(doc(getDb(), COLLECTIONS.communityPosts, postId), {
      ...patch,
      editedAt: serverTimestamp(),
    }),
  );
}

/** What the author's Delete writes: exactly the two fields the rules allow. */
const removal = () => ({ status: 'removed', removedAt: serverTimestamp() });

/**
 * Deletes my own post for everyone (T611). A soft delete: the rules refuse a
 * real one so replies do not orphan, and moderators can still see what was
 * posted. It cannot be undone from the app, and is refused on a post a
 * moderator has hidden.
 */
export async function deleteOwnPost(postId: string): Promise<WriteResult> {
  if (isFixtureId(postId)) return SAMPLE_REFUSED;
  return runWrite('delete post', () =>
    updateDoc(doc(getDb(), COLLECTIONS.communityPosts, postId), removal()),
  );
}

/** The same for my own reply (T611). Replies to it stay, at the top level. */
export async function deleteOwnReply(postId: string, replyId: string): Promise<WriteResult> {
  if (isFixtureId(postId)) return SAMPLE_REFUSED;
  return runWrite('delete reply', () =>
    updateDoc(doc(getDb(), COLLECTIONS.communityPosts, postId, SUBCOLLECTIONS.replies, replyId), removal()),
  );
}

/**
 * `status` is written here, and it is written as `visible`.
 *
 * The field arrived on `CommunityReplyDoc` with moderation, after the first
 * replies were already in the database, and nothing in the app set it. The
 * rules now require it on create and require it to say `visible`, so a reply
 * can neither arrive already hidden nor arrive in no list at all.
 *
 * `parentId` (T498) makes this a reply to another reply in the same post. It is
 * left off entirely for a reply to the post, since the rules refuse `null`.
 */
export async function addReply(
  postId: string,
  authorId: string,
  body: string,
  parentId?: string | null,
): Promise<WriteResult> {
  if (isFixtureId(postId)) {
    // A sample post keeps my reply on this phone only (T509).
    let added: string | null = null;
    await updateSampleLocal(authorId, (st) => {
      const r = addSampleReply(st, postId, body, parentId, Date.now());
      added = r.id;
      return r.state;
    });
    return added ? { ok: true, error: null } : SAMPLE_REFUSED;
  }
  const result = await runWrite('add reply', () =>
    addDoc(collection(getDb(), COLLECTIONS.communityPosts, postId, SUBCOLLECTIONS.replies), {
      authorId,
      body,
      status: 'visible',
      ...(parentId ? { parentId } : {}),
      createdAt: serverTimestamp(),
    }),
  );
  if (result.ok) notePoints('reply');
  return result;
}

/** A post, or one reply in it: what a reaction hangs off. */
export interface ReactionTarget {
  postId: string;
  replyId?: string;
}

function reactionsPath(t: ReactionTarget): [string, ...string[]] {
  return t.replyId
    ? [COLLECTIONS.communityPosts, t.postId, SUBCOLLECTIONS.replies, t.replyId, SUBCOLLECTIONS.reactions]
    : [COLLECTIONS.communityPosts, t.postId, SUBCOLLECTIONS.reactions];
}

/**
 * Every reaction on a post or a reply, live (T498).
 *
 * One document per person per emoji, so the counts, the reader's own chips
 * and the "who reacted" list all come from this one listener and agree with
 * each other. Older documents (build 4's short names, and the pre-T498 bare
 * uid) read as their emoji (`normaliseReaction`). The post screen opens one of these for
 * the post and one per reply on screen, bounded by `PAGE_SIZE`.
 */
export function useReactions(target: ReactionTarget | null) {
  const sample = isFixtureId(target?.postId);
  const local = useSampleLocal();
  const path = target && !sample ? reactionsPath(target) : null;
  const { data, error } = useCollection<RawReaction>(
    () => (path ? collection(getDb(), ...path) : null),
    [path?.join('/')],
    (id, d) => ({ id, uid: d?.uid, emoji: d?.emoji, createdAt: d?.createdAt }),
  );
  if (sample && target) {
    const key = sampleTargetKey(target.postId, target.replyId);
    const reactions = [
      ...((FIXTURE_COMMUNITY_REACTIONS[key] ?? []) as RawReaction[]),
      ...sampleReactionDocs(local.state, key, local.uid),
    ];
    return { reactions, error: null };
  }
  return { reactions: data, error };
}

/**
 * Turns `emoji` on or off for `uid`, worked out from the documents already
 * on screen (`reactionToggle`). Off deletes every document of theirs with
 * that emoji, old shape included.
 */
export async function toggleReaction(
  target: ReactionTarget,
  uid: string,
  emoji: string,
  current: RawReaction[],
): Promise<WriteResult> {
  if (isFixtureId(target.postId)) {
    // On this phone only (T509): a sample id never reaches Firestore.
    const key = sampleTargetKey(target.postId, target.replyId);
    await updateSampleLocal(uid, (st) => toggleSampleReaction(st, key, uid, emoji, current, Date.now()));
    return { ok: true, error: null };
  }
  const step = reactionToggle(current, uid, emoji);
  const path = reactionsPath(target);
  const result = await runWrite('toggle reaction', async () => {
    if (step.action === 'add') {
      await setDoc(doc(getDb(), ...path, step.docId), {
        uid,
        emoji: step.emoji,
        createdAt: serverTimestamp(),
      });
    } else if (step.action === 'remove') {
      await Promise.all(step.docIds.map((id) => deleteDoc(doc(getDb(), ...path, id))));
    }
  });
  if (result.ok && step.action === 'add') notePoints('reaction');
  return result;
}
