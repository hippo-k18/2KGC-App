import { Timestamp } from 'firebase/firestore';

import { reactionDocId, type CommunityReplyDoc, type MessageDoc, type WithId } from '@kgc/shared';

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

export interface SampleLocalState {
  /** My reactions, by target: a post id, or `postId/replyId`. */
  reactions: Record<string, LocalReaction[]>;
  /** My replies, by sample post id. */
  replies: Record<string, LocalReply[]>;
  /** What I sent each sample person, by their uid. */
  messages: Record<string, LocalMessage[]>;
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
