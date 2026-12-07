import { useMemo } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  limit,
  limitToLast,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';

import {
  COLLECTIONS,
  COMMUNITY_CATEGORIES,
  EVENT_ID,
  SUBCOLLECTIONS,
  communityCategoryLabel,
  replyIsVisible,
  type CommunityPostDoc,
  type CommunityReplyDoc,
  type WithId,
} from '@kgc/shared';

import {
  FIXTURE_COMMUNITY_POSTS,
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
  addSampleReply,
  sampleReactionDocs,
  sampleReplyDocs,
  sampleTargetKey,
  toggleSampleReaction,
} from '@/lib/data/sample-local-core';

export type Post = WithId<CommunityPostDoc>;
export type Reply = WithId<CommunityReplyDoc>;

/**
 * The board's categories, re-exported under the names the screens already use.
 *
 * The list itself is `COMMUNITY_CATEGORIES` in `@kgc/shared`: it was declared
 * here, in the dashboard's `engagement.ts` and again in its moderation queue,
 * and the copies had already drifted — the dashboard was printing "Meet-up" and
 * "Ride share" for the categories this screen calls "Meet-ups" and "Travel".
 * These two aliases keep the call sites reading in the app's own vocabulary
 * while there is only one list.
 */
export const CATEGORIES = COMMUNITY_CATEGORIES;

export const categoryLabel = communityCategoryLabel;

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

export function useCommunityPosts(category: string | null) {
  const modes = useSourceModes();
  const { data, error, loading, status, retry } = useCollection<Post>(
    () => {
      const base = [
        where('eventId', '==', EVENT_ID),
        where('status', '==', 'visible'),
      ];
      return category
        ? query(
            collection(getDb(), COLLECTIONS.communityPosts),
            ...base,
            where('category', '==', category),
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
    [category],
    (id, d) => ({ id, ...d }) as Post,
  );
  /*
   * The sample board (T503, T503b). Real posts always show, newest first, with
   * the read-only sample topics below them in `sample` and `auto`; `real`
   * shows only Firestore. In `sample` mode the sample covers a slow or failed
   * read, so the board shows it instead of a spinner or an error.
   */
  const mode = modes.community;
  const chosen = useMemo(
    () =>
      chooseCommunity(
        mode,
        data,
        status,
        category ? FIXTURE_COMMUNITY_POSTS.filter((p) => p.category === category) : FIXTURE_COMMUNITY_POSTS,
      ),
    [mode, data, status, category],
  );
  const sampleCovers = mode === 'sample';
  return {
    posts: chosen.data,
    /** True when sample topics are on the board, for the "Sample content" note. */
    hasSample: chosen.hasSample,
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
  const live = useDocument<Post>(
    () => (id && !sample ? doc(getDb(), COLLECTIONS.communityPosts, id) : null),
    [id, sample],
    (docId, d) => ({ id: docId, ...d }) as Post,
  );
  if (sample) {
    const post = FIXTURE_COMMUNITY_POSTS.find((p) => p.id === id) ?? null;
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
  const { data, error, retry } = useCollection<Reply>(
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
    (id, d) => ({ id, ...d }) as Reply,
  );
  if (sample) {
    // The bundle's replies, then mine from this phone (T509).
    const replies = [
      ...(FIXTURE_COMMUNITY_REPLIES[postId!] ?? []),
      ...sampleReplyDocs(local.state, postId!, local.uid),
    ];
    return { replies, error: null, retry };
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
  return { replies, error, retry };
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

export async function createPost(input: {
  authorId: string;
  category: string;
  title: string;
  body: string;
}): Promise<WriteResult> {
  // `replyCount` and `reactionCount` start at zero and are never written again
  // from a client — a Cloud Function trigger owns them. The security rules
  // reject a create that arrives pre-counted.
  return runWrite('create post', () =>
    addDoc(collection(getDb(), COLLECTIONS.communityPosts), {
      ...input,
      eventId: EVENT_ID,
      status: 'visible',
      replyCount: 0,
      reactionCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );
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
  return runWrite('add reply', () =>
    addDoc(collection(getDb(), COLLECTIONS.communityPosts, postId, SUBCOLLECTIONS.replies), {
      authorId,
      body,
      status: 'visible',
      ...(parentId ? { parentId } : {}),
      createdAt: serverTimestamp(),
    }),
  );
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
  return runWrite('toggle reaction', async () => {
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
}
