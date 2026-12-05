import {
  COMMUNITY_REACTIONS,
  LEGACY_REACTION_EMOJI,
  QUICK_REACTIONS,
  REACTION_ID_SEPARATOR,
  reactionDocId,
} from '@kgc/shared';

/**
 * Reactions on a post or a reply, worked out from the reaction documents
 * (T498). Pure, so the counting and the toggle are tested without Firestore.
 *
 * The counts come from documents the rules bind to a uid, one per person per
 * emoji. Nothing here reads or writes a counter.
 */

/** One reaction document as it came off the wire. */
export interface RawReaction {
  id: string;
  uid?: unknown;
  emoji?: unknown;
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
  /** Who reacted, in the order the documents arrived. */
  uids: string[];
}

/**
 * Reads a document in either shape.
 *
 * New: id `{uid}__{key}`, fields `{uid, emoji}`. Old (before T498): id is the
 * bare uid, `emoji` is 👍 or missing. An old doc with no `uid` field takes
 * the id as its uid. Anything that names nobody is dropped.
 */
export function normaliseReaction(raw: RawReaction): ReactionRecord | null {
  const fromId = raw.id.includes(REACTION_ID_SEPARATOR)
    ? raw.id.slice(0, raw.id.indexOf(REACTION_ID_SEPARATOR))
    : raw.id;
  const uid = typeof raw.uid === 'string' && raw.uid ? raw.uid : fromId;
  if (!uid) return null;
  const emoji = typeof raw.emoji === 'string' && raw.emoji ? raw.emoji : LEGACY_REACTION_EMOJI;
  return { docId: raw.id, uid, emoji };
}

const ORDER = new Map<string, number>(COMMUNITY_REACTIONS.map((r, i) => [r.emoji, i]));

/**
 * Counts per emoji. One person counts once per emoji even if both an old and a
 * new document say so. Ordered by the reaction list, so a chip does not jump
 * when somebody taps it; an emoji not on the list (only possible in old data)
 * goes last.
 */
export function summariseReactions(
  raws: RawReaction[],
  me: string | undefined,
): ReactionSummary[] {
  const byEmoji = new Map<string, ReactionSummary>();
  for (const raw of raws) {
    const r = normaliseReaction(raw);
    if (!r) continue;
    let s = byEmoji.get(r.emoji);
    if (!s) {
      s = { emoji: r.emoji, count: 0, mine: false, uids: [] };
      byEmoji.set(r.emoji, s);
    }
    if (s.uids.includes(r.uid)) continue;
    s.uids.push(r.uid);
    s.count += 1;
    if (me && r.uid === me) s.mine = true;
  }
  return [...byEmoji.values()].sort(
    (a, b) => (ORDER.get(a.emoji) ?? Infinity) - (ORDER.get(b.emoji) ?? Infinity),
  );
}

/**
 * The chips a post shows: the quick row always, with counts where there are
 * any, then any other emoji somebody used.
 */
export function chipsWithQuickRow(summary: ReactionSummary[]): ReactionSummary[] {
  const by = new Map(summary.map((s) => [s.emoji, s]));
  const quick = QUICK_REACTIONS.map(
    (q) => by.get(q.emoji) ?? { emoji: q.emoji, count: 0, mine: false, uids: [] },
  );
  const quickSet = new Set<string>(QUICK_REACTIONS.map((q) => q.emoji));
  return [...quick, ...summary.filter((s) => !quickSet.has(s.emoji))];
}

export type ReactionToggle =
  | { action: 'add'; docId: string }
  | { action: 'remove'; docIds: string[] }
  | { action: 'none' };

/**
 * What a tap on `emoji` does for `me`.
 *
 * On: removes every document of mine with that emoji, old shape included, so
 * a person who reacted before T498 can take their thumb back. Off: writes the
 * new-shape document, or nothing for an emoji the rules would refuse.
 */
export function reactionToggle(
  raws: RawReaction[],
  me: string,
  emoji: string,
): ReactionToggle {
  const mine = raws
    .map(normaliseReaction)
    .filter((r): r is ReactionRecord => !!r && r.uid === me && r.emoji === emoji)
    .map((r) => r.docId);
  if (mine.length) return { action: 'remove', docIds: mine };
  const docId = reactionDocId(me, emoji);
  return docId ? { action: 'add', docId } : { action: 'none' };
}

/** "👍 3, ❤️ 1" for a screen reader, or empty. */
export function reactionsSentence(summary: ReactionSummary[]): string {
  return summary
    .filter((s) => s.count > 0)
    .map((s) => `${s.emoji} ${s.count}`)
    .join(', ');
}
