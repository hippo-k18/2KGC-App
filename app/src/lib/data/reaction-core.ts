import {
  COMMUNITY_REACTIONS,
  LEGACY_REACTION_EMOJI,
  QUICK_REACTIONS,
  REACTION_ID_SEPARATOR,
  canonicalReactionEmoji,
  reactionDocEmoji,
  reactionDocId,
  reactionIdentity,
} from '@kgc/shared';

/**
 * Reactions on a post or a reply, worked out from the reaction documents
 * (T498, any emoji since T505). Pure, so the counting and the toggle are
 * tested without Firestore.
 *
 * The counts come from documents the rules bind to a uid, one per person per
 * emoji. Nothing here reads or writes a counter.
 */

/** One reaction document as it came off the wire. */
export interface RawReaction {
  id: string;
  uid?: unknown;
  emoji?: unknown;
  /** A Firestore Timestamp, `null` while a local write is pending, or absent. */
  createdAt?: unknown;
}

/** One person's reaction with one emoji, and the document that holds it. */
export interface ReactionRecord {
  docId: string;
  uid: string;
  emoji: string;
}

export interface ReactionSummary {
  emoji: string;
  count: number;
  /** Whether the signed-in reader is one of them. */
  mine: boolean;
  /** Who reacted, earliest first. */
  uids: string[];
}

/**
 * Reads a document in any of its three shapes:
 *
 * - build 5: id `{uid}__{hex}` (`u1__1f44d`). The key must spell `emoji`,
 *   which the rules cannot check, so a document where it does not is dropped.
 * - build 4: id `{uid}__{name}` (`u1__thumbsup`), read as the emoji the name
 *   stands for whatever `emoji` says.
 * - before T498: id is the bare uid, `emoji` is 👍 or missing.
 *
 * An old doc with no `uid` field takes the id as its uid. Anything that names
 * nobody, or no emoji, is dropped.
 */
export function normaliseReaction(raw: RawReaction): ReactionRecord | null {
  const fromId = raw.id.includes(REACTION_ID_SEPARATOR)
    ? raw.id.slice(0, raw.id.indexOf(REACTION_ID_SEPARATOR))
    : raw.id;
  const uid = typeof raw.uid === 'string' && raw.uid ? raw.uid : fromId;
  if (!uid) return null;
  const emoji = raw.id.includes(REACTION_ID_SEPARATOR)
    ? reactionDocEmoji(raw.id, raw.emoji)
    : reactionDocEmoji(raw.id, raw.emoji ?? LEGACY_REACTION_EMOJI);
  if (!emoji) return null;
  return { docId: raw.id, uid, emoji };
}

/** When a document was written, for ordering: old data first, pending writes last. */
function writtenAt(raw: RawReaction): number {
  const t = raw.createdAt;
  if (t === null) return Infinity;
  if (t && typeof t === 'object' && 'toMillis' in t && typeof t.toMillis === 'function') {
    return (t as { toMillis: () => number }).toMillis();
  }
  return 0;
}

/** The list's own form of an emoji (❤️ rather than ❤), so a chip does not change shape. */
const LIST_FORM = new Map<string, string>(
  COMMUNITY_REACTIONS.map((r) => [reactionIdentity(r.emoji), r.emoji]),
);

/**
 * Counts per emoji. One person counts once per emoji, even with documents from
 * two builds or with and without a variation selector (`reactionIdentity`).
 * The emoji used first comes first, so a chip does not move when somebody
 * taps it.
 */
export function summariseReactions(
  raws: RawReaction[],
  me: string | undefined,
): ReactionSummary[] {
  const records = raws
    .map((raw, i) => ({ r: normaliseReaction(raw), at: writtenAt(raw), i }))
    .filter((x): x is { r: ReactionRecord; at: number; i: number } => !!x.r)
    .sort((a, b) => a.at - b.at || a.i - b.i);
  const byEmoji = new Map<string, ReactionSummary>();
  for (const { r } of records) {
    const id = reactionIdentity(r.emoji);
    let s = byEmoji.get(id);
    if (!s) {
      s = { emoji: LIST_FORM.get(id) ?? r.emoji, count: 0, mine: false, uids: [] };
      byEmoji.set(id, s);
    }
    if (s.uids.includes(r.uid)) continue;
    s.uids.push(r.uid);
    s.count += 1;
    if (me && r.uid === me) s.mine = true;
  }
  return [...byEmoji.values()];
}

/** The emoji I have reacted with, as identities (`reactionIdentity`). */
export function myReactionIdentities(summary: ReactionSummary[]): Set<string> {
  return new Set(summary.filter((s) => s.mine).map((s) => reactionIdentity(s.emoji)));
}

/**
 * The chips a post shows: the quick row always, in its own order, with counts
 * where there are any, then every other emoji in the order it was first used.
 */
export function chipsWithQuickRow(summary: ReactionSummary[]): ReactionSummary[] {
  const by = new Map(summary.map((s) => [reactionIdentity(s.emoji), s]));
  const quick = QUICK_REACTIONS.map(
    (q) => by.get(reactionIdentity(q.emoji)) ?? { emoji: q.emoji, count: 0, mine: false, uids: [] },
  );
  const quickSet = new Set<string>(QUICK_REACTIONS.map((q) => reactionIdentity(q.emoji)));
  return [...quick, ...summary.filter((s) => !quickSet.has(reactionIdentity(s.emoji)))];
}

export type ReactionToggle =
  | { action: 'add'; docId: string; emoji: string }
  | { action: 'remove'; docIds: string[] }
  | { action: 'none' };

/**
 * What a tap on `emoji` does for `me`.
 *
 * On: removes every document of mine with that emoji, older shapes included,
 * so a person who reacted from build 4 can take it back. Off: writes the
 * build 5 document, or nothing for something that is not one emoji.
 */
export function reactionToggle(
  raws: RawReaction[],
  me: string,
  emoji: string,
): ReactionToggle {
  const id = reactionIdentity(emoji);
  const mine = raws
    .map(normaliseReaction)
    .filter((r): r is ReactionRecord => !!r && r.uid === me && reactionIdentity(r.emoji) === id)
    .map((r) => r.docId);
  if (mine.length) return { action: 'remove', docIds: mine };
  const written = LIST_FORM.get(id) ?? canonicalReactionEmoji(emoji);
  const docId = reactionDocId(me, written);
  return docId ? { action: 'add', docId, emoji: written } : { action: 'none' };
}

/** "👍 3, ❤️ 1" for a screen reader, or empty. */
export function reactionsSentence(summary: ReactionSummary[]): string {
  return summary
    .filter((s) => s.count > 0)
    .map((s) => `${s.emoji} ${s.count}`)
    .join(', ');
}
