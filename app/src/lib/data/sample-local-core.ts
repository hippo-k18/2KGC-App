import { Timestamp } from 'firebase/firestore';

import {
  TOPIC_DESCRIPTION_MAX,
  normaliseTopicTitle,
  reactionDocId,
  topicKey,
  topicTitleProblem,
  type CommunityPostDoc,
  type CommunityReplyDoc,
  type MessageDoc,
  type TopicRecord,
  type WithId,
} from '@kgc/shared';

import { FIXTURE_PREFIX } from '@/data/demo/ids';
import { reactionToggle, type RawReaction } from '@/lib/data/reaction-core';

/**
 * What a signed-in person does to the sample content (T509), kept on this
 * phone only.
 *
 * Sample topics, replies and people (T503) have invented `demo-` ids, and
 * nothing with one of those ids may ever reach Firestore. Build 5 made them
 * read-only for that reason, which read as broken. Now a reaction, a reply or
 * a message to a sample person is stored here, per account, in AsyncStorage,
 * and merged into what the screens show. Pure, so it is tested without a phone.
 */

export interface LocalReaction {
  emoji: string;
  at: number;
}
export interface LocalReply {
  id: string;
  body: string;
  parentId?: string;
  at: number;
}
export interface LocalMessage {
  id: string;
  body: string;
  at: number;
}

/** A topic I created while Community was on sample (T541). */
export interface LocalTopic {
  id: string;
  title: string;
  description?: string;
  at: number;
}
/** A post I filed in one of my on-phone topics (T541). */
export interface LocalPost {
  id: string;
  topicId: string;
  title: string;
  body: string;
  at: number;
}

export interface SampleLocalState {
  /** My reactions, by target: a post id, or `postId/replyId`. */
  reactions: Record<string, LocalReaction[]>;
  /** My replies, by sample post id. */
  replies: Record<string, LocalReply[]>;
  /** What I sent each sample person, by their uid. */
  messages: Record<string, LocalMessage[]>;
  /** Topics I created in sample mode, oldest first. Absent in stores from before T541. */
  topics?: LocalTopic[];
  /** Posts in those topics, oldest first. */
  posts?: LocalPost[];
}

export const EMPTY_SAMPLE_STATE: SampleLocalState = Object.freeze({
  reactions: {},
  replies: {},
  messages: {},
}) as SampleLocalState;

/** Bounds, so the phone's storage cannot grow without end. */
export const MAX_BODY = 2000;
export const MAX_PER_THREAD = 200;
export const MAX_REACTIONS_PER_TARGET = 50;

/** Every local reply id starts like this, so every sample guard still sees a `demo-` id. */
export const LOCAL_REPLY_PREFIX = `${FIXTURE_PREFIX}local-r-`;
export const LOCAL_MESSAGE_PREFIX = `${FIXTURE_PREFIX}local-m-`;
export const LOCAL_TOPIC_PREFIX = `${FIXTURE_PREFIX}local-t-`;
export const LOCAL_POST_PREFIX = `${FIXTURE_PREFIX}local-p-`;
/** On-phone topics, so a sample board cannot grow without end. */
export const MAX_LOCAL_TOPICS = 50;
export const MAX_LOCAL_POSTS = 200;
export const MAX_TITLE = 120;

export function storageKeyFor(uid: string): string {
  return `kgc.sampleLocal.v1.${uid}`;
}

/** The key a reaction hangs off: the post, or one reply in it. */
export function sampleTargetKey(postId: string, replyId?: string): string {
  return replyId ? `${postId}/${replyId}` : postId;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function listOf<T>(v: unknown, ok: (x: Record<string, unknown>) => boolean): T[] {
  return Array.isArray(v) ? (v.filter((x) => isObj(x) && ok(x)) as T[]) : [];
}

function mapOf<T>(v: unknown, ok: (x: Record<string, unknown>) => boolean): Record<string, T[]> {
  if (!isObj(v)) return {};
  const out: Record<string, T[]> = {};
  for (const [k, list] of Object.entries(v)) {
    const items = listOf<T>(list, ok);
    if (items.length) out[k] = items;
  }
  return out;
}

const str = (v: unknown) => typeof v === 'string' && v.length > 0;
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

/** Reads what was stored, dropping anything malformed rather than failing. */
export function parseSampleState(raw: string | null | undefined): SampleLocalState {
  if (!raw) return EMPTY_SAMPLE_STATE;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return EMPTY_SAMPLE_STATE;
  }
  if (!isObj(v)) return EMPTY_SAMPLE_STATE;
  return {
    reactions: mapOf<LocalReaction>(v.reactions, (x) => str(x.emoji) && num(x.at)),
    replies: mapOf<LocalReply>(
      v.replies,
      (x) => str(x.id) && String(x.id).startsWith(LOCAL_REPLY_PREFIX) && str(x.body) && num(x.at)
        && (x.parentId === undefined || str(x.parentId)),
    ),
    messages: mapOf<LocalMessage>(v.messages, (x) => str(x.id) && str(x.body) && num(x.at)),
    topics: listOf<LocalTopic>(
      v.topics,
      (x) => str(x.id) && String(x.id).startsWith(LOCAL_TOPIC_PREFIX) && str(x.title) && num(x.at)
        && (x.description === undefined || typeof x.description === 'string'),
    ),
    posts: listOf<LocalPost>(
      v.posts,
      (x) => str(x.id) && String(x.id).startsWith(LOCAL_POST_PREFIX) && str(x.topicId)
        && str(x.title) && str(x.body) && num(x.at),
    ),
  };
}

/** My reactions on one target, as documents the reaction code already reads. */
export function sampleReactionDocs(
  state: SampleLocalState,
  key: string,
  uid: string | undefined,
): RawReaction[] {
  if (!uid) return [];
  const out: RawReaction[] = [];
  for (const r of state.reactions[key] ?? []) {
    const id = reactionDocId(uid, r.emoji);
    if (id) out.push({ id, uid, emoji: r.emoji, createdAt: Timestamp.fromMillis(r.at) });
  }
  return out;
}

/**
 * Turns `emoji` on or off for me on one sample target, with the same rule as a
 * real reaction (`reactionToggle`): `current` is everything on screen, the
 * sample people's reactions included.
 */
export function toggleSampleReaction(
  state: SampleLocalState,
  key: string,
  uid: string,
  emoji: string,
  current: RawReaction[],
  now: number,
): SampleLocalState {
  const mineOnly = sampleReactionDocs(state, key, uid);
  // Only my local documents can be on; the bundle has none of mine.
  const step = reactionToggle([...current.filter((r) => r.uid !== uid), ...mineOnly], uid, emoji);
  const list = state.reactions[key] ?? [];
  if (step.action === 'add') {
    if (list.length >= MAX_REACTIONS_PER_TARGET) return state;
    return { ...state, reactions: { ...state.reactions, [key]: [...list, { emoji: step.emoji, at: now }] } };
  }
  if (step.action === 'remove') {
    const gone = new Set(step.docIds);
    const next = list.filter((r) => !gone.has(reactionDocId(uid, r.emoji) ?? ''));
    const reactions = { ...state.reactions };
    if (next.length) reactions[key] = next;
    else delete reactions[key];
    return { ...state, reactions };
  }
  return state;
}

/** Adds my reply to a sample post. Empty or too-long text, or a full thread, changes nothing. */
export function addSampleReply(
  state: SampleLocalState,
  postId: string,
  body: string,
  parentId: string | null | undefined,
  now: number,
): { state: SampleLocalState; id: string | null } {
  const text = body.trim();
  const list = state.replies[postId] ?? [];
  if (!text || text.length > MAX_BODY || list.length >= MAX_PER_THREAD) return { state, id: null };
  const id = `${LOCAL_REPLY_PREFIX}${now.toString(36)}-${list.length}`;
  const reply: LocalReply = { id, body: text, at: now, ...(parentId ? { parentId } : {}) };
  return { state: { ...state, replies: { ...state.replies, [postId]: [...list, reply] } }, id };
}

/** My replies on one sample post, shaped like the replies Firestore returns. */
export function sampleReplyDocs(
  state: SampleLocalState,
  postId: string,
  uid: string | undefined,
): WithId<CommunityReplyDoc>[] {
  if (!uid) return [];
  return (state.replies[postId] ?? []).map((r) => ({
    id: r.id,
    authorId: uid,
    body: r.body,
    status: 'visible' as const,
    ...(r.parentId ? { parentId: r.parentId } : {}),
    createdAt: Timestamp.fromMillis(r.at),
  }));
}

/** Adds a message I sent to a sample person. */
export function addSampleMessage(
  state: SampleLocalState,
  to: string,
  body: string,
  now: number,
): { state: SampleLocalState; id: string | null } {
  const text = body.trim();
  const list = state.messages[to] ?? [];
  if (!text || text.length > MAX_BODY) return { state, id: null };
  const id = `${LOCAL_MESSAGE_PREFIX}${now.toString(36)}-${list.length}`;
  // Oldest drop off past the cap, like a phone's own message history.
  const next = [...list, { id, body: text, at: now }].slice(-MAX_PER_THREAD);
  return { state: { ...state, messages: { ...state.messages, [to]: next } }, id };
}

/** My messages to one sample person, shaped like Firestore's. */
export function sampleMessageDocs(
  state: SampleLocalState,
  to: string,
  uid: string | undefined,
): WithId<MessageDoc>[] {
  if (!uid) return [];
  return (state.messages[to] ?? []).map((m) => ({
    id: m.id,
    senderId: uid,
    body: m.body,
    sentAt: Timestamp.fromMillis(m.at),
  }));
}

/** Sample people I have written to, newest conversation first, for the inbox. */
export function sampleConversations(
  state: SampleLocalState,
): { to: string; last: LocalMessage }[] {
  return Object.entries(state.messages)
    .filter(([, list]) => list.length > 0)
    .map(([to, list]) => ({ to, last: list[list.length - 1] }))
    .sort((a, b) => b.last.at - a.last.at);
}

/** The id an on-phone topic is kept under: the sample prefix, then its key. */
export function localTopicId(title: string): string {
  return `${LOCAL_TOPIC_PREFIX}${topicKey(title)}`;
}

/**
 * Adds a topic I created in sample mode (T541). The same title checks as a
 * real topic, so the phone never keeps one the server would refuse, and the
 * same one-topic-per-name rule. No daily limit: nobody else sees it.
 */
export function addSampleTopic(
  state: SampleLocalState,
  title: string,
  description: string | undefined,
  now: number,
): { state: SampleLocalState; id: string | null; problem: string | null } {
  const list = state.topics ?? [];
  const problem = topicTitleProblem(title);
  if (problem) return { state, id: null, problem };
  const id = localTopicId(title);
  if (list.some((t) => t.id === id)) return { state, id, problem: null };
  if (list.length >= MAX_LOCAL_TOPICS) return { state, id: null, problem: 'This phone holds enough sample topics.' };
  const desc = description?.trim().slice(0, TOPIC_DESCRIPTION_MAX);
  const topic: LocalTopic = { id, title: normaliseTopicTitle(title), at: now, ...(desc ? { description: desc } : {}) };
  return { state: { ...state, topics: [...list, topic] }, id, problem: null };
}

/** Takes one of my on-phone topics off the board, if nothing has been posted in it. */
export function removeSampleTopic(state: SampleLocalState, id: string): SampleLocalState {
  const list = state.topics ?? [];
  if (!list.some((t) => t.id === id) || (state.posts ?? []).some((p) => p.topicId === id)) return state;
  return { ...state, topics: list.filter((t) => t.id !== id) };
}

/** Adds my post to one of my on-phone topics. */
export function addSamplePost(
  state: SampleLocalState,
  topicId: string,
  title: string,
  body: string,
  now: number,
): { state: SampleLocalState; id: string | null } {
  const list = state.posts ?? [];
  const t = title.trim();
  const b = body.trim();
  // Only a sample topic (bundled or on this phone): a real one is in Firestore.
  if (!topicId.startsWith(FIXTURE_PREFIX)) return { state, id: null };
  if (!t || !b || t.length > MAX_TITLE || b.length > MAX_BODY || list.length >= MAX_LOCAL_POSTS) {
    return { state, id: null };
  }
  const id = `${LOCAL_POST_PREFIX}${now.toString(36)}-${list.length}`;
  return { state: { ...state, posts: [...list, { id, topicId, title: t, body: b, at: now }] }, id };
}

/** My on-phone topics as the records the board lists. */
export function sampleTopicRecords(state: SampleLocalState, uid: string | undefined): TopicRecord[] {
  const posts = state.posts ?? [];
  return (state.topics ?? []).map((t) => {
    const mine = posts.filter((p) => p.topicId === t.id);
    return {
      id: t.id,
      title: t.title,
      ...(t.description ? { description: t.description } : {}),
      ...(uid ? { createdBy: uid } : {}),
      status: 'visible' as const,
      pinned: false,
      createdAt: t.at,
      lastPostAt: mine.length ? mine[mine.length - 1].at : 0,
      postCount: mine.length,
      local: true,
      sample: true,
    };
  });
}

/** My on-phone posts, shaped like the posts Firestore returns, newest first. */
export function samplePostDocs(
  state: SampleLocalState,
  uid: string | undefined,
  eventId: string,
): WithId<CommunityPostDoc>[] {
  if (!uid) return [];
  return [...(state.posts ?? [])]
    .sort((a, b) => b.at - a.at)
    .map((p) => ({
      id: p.id,
      eventId,
      authorId: uid,
      category: p.topicId,
      title: p.title,
      body: p.body,
      status: 'visible' as const,
      replyCount: 0,
      reactionCount: 0,
      createdAt: Timestamp.fromMillis(p.at),
      updatedAt: Timestamp.fromMillis(p.at),
    }));
}
