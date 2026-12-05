import {
  canonicalReactionEmoji,
  emojiFromKey,
  emojiKey,
  isReactionEmoji,
} from "./reaction-emoji.js";

/**
 * The community board's categories — the ids *and* the words printed beside
 * them, in one declaration.
 *
 * ── Why the labels moved here ───────────────────────────────────────────────
 *
 * The ids were shared and the labels were not, so three installs each kept
 * their own copy and two of them had already drifted: the app called `meetup`
 * "Meet-ups" and `ride-share` "Travel", while the dashboard's moderation queue
 * and its engagement lib both said "Meet-up" and "Ride share". An organizer
 * deciding whether to hide a post was therefore reading a category name that
 * appears nowhere in the app, which is precisely the wrong moment to be looking
 * at a different product from the person who wrote the post.
 *
 * The app's wording wins because the app is where a human chooses one. These
 * strings are on the filter chips, in the composer's picker and on the badge at
 * the top of every post detail; the dashboard only ever renders them back to
 * staff. When two surfaces disagree about a name, the one an attendee typed
 * under is the name.
 *
 * ── One list, not a list and a union ────────────────────────────────────────
 *
 * `CommunityCategory` is derived from this array rather than written out beside
 * it, and `CommunityPostDoc.category` is that type. A seventh category is one
 * line here and the type, the labels and every exhaustive `Record` follow — the
 * shape of drift this file exists to remove, rather than a smaller copy of it.
 *
 * Presentation beyond the name stays out. The app keys its icons and tints off
 * these ids in `community/index.tsx` and deliberately does not fold them in:
 * the importer and any future Cloud Function read the ids too and have no
 * business knowing what a `storefront` is.
 */
export const COMMUNITY_CATEGORIES = [
  { id: "meetup", label: "Meet-ups" },
  { id: "ride-share", label: "Travel" },
  { id: "jobs", label: "Jobs" },
  { id: "questions", label: "Questions" },
  { id: "lost-and-found", label: "Lost & found" },
  { id: "ice-breakers", label: "Ice breakers" },
] as const;

/** The stored value of `CommunityPostDoc.category`. */
export type CommunityCategory = (typeof COMMUNITY_CATEGORIES)[number]["id"];

/**
 * Category id → printed name.
 *
 * A `Record` keyed by the union, so a category added to the array above without
 * a label is a type error rather than a screen that prints an id.
 */
export const COMMUNITY_CATEGORY_LABEL: Record<CommunityCategory, string> =
  Object.fromEntries(COMMUNITY_CATEGORIES.map((c) => [c.id, c.label])) as Record<
    CommunityCategory,
    string
  >;

/**
 * The label for a category id that came out of Firestore.
 *
 * Takes a plain `string` and falls back to it, because a stored document can
 * hold a category this build has never heard of — a seed from a later version,
 * or one that was removed. Printing the raw id is ugly and honest; printing
 * nothing hides a post.
 */
export function communityCategoryLabel(id: string): string {
  return COMMUNITY_CATEGORY_LABEL[id as CommunityCategory] ?? id;
}

/**
 * Whether a reply should be shown to an attendee.
 *
 * ── What enforces this, and what this function is for ───────────────────────
 *
 * ⚠️ This block used to say a `list` could not be constrained by rules and that
 * this function was the only thing taking a hidden reply off the board. Both
 * halves were wrong, and while they stood the hide was a courtesy. A rules
 * `list` is evaluated against the fields the QUERY constrains, so
 * `firestore.rules` can require — and does require — that a reply query carry
 * `where('status', '==', 'visible')`. A hidden reply is not returned to an
 * attendee by any query, and `allow get` keeps it from being fetched on its
 * own. `tests/rules/firestore.test.ts` pins both verbs.
 *
 * So this is the second filter, not the only one. It still earns its place:
 * the dashboard reads the board with the Admin SDK, which bypasses rules
 * entirely, and a reader that widens its query one day should not start
 * printing moderated text.
 *
 * It tolerates an absent `status` because a reply written before the field
 * existed is a visible reply, not a hidden one. Such a reply is in no filtered
 * query at all — Firestore cannot ask for a field that is absent — which is
 * what `scripts/ops/backfill-reply-status.ts` is for.
 *
 * It lives here rather than in the app so there is one sentence deciding it —
 * the dashboard's moderation screen reasons about the same field, and a second
 * copy that read `status === 'visible'` would quietly drop the older replies.
 */
export function replyIsVisible(reply: { status?: string }): boolean {
  return !reply.status || reply.status === "visible";
}

/**
 * The emoji a post or reply can be reacted with (T498).
 *
 * Since T505 any emoji can be a reaction, and this list is two things: the
 * quick row (the first `QUICK_REACTION_COUNT`), and build 4's short names.
 * Build 4 clients still write `{uid}__{key}` with these keys, so
 * `firestore.rules` keeps the map (`reactionKeysRulesMap()`, pinned by
 * `community.test.ts`) and the app reads each key as its emoji. Do not rename
 * or remove an entry while build 4 is in use.
 */
export const COMMUNITY_REACTIONS = [
  { key: "thumbsup", emoji: "👍", label: "Thumbs up" },
  { key: "heart", emoji: "❤️", label: "Heart" },
  { key: "joy", emoji: "😂", label: "Laughing" },
  { key: "tada", emoji: "🎉", label: "Party" },
  { key: "thinking", emoji: "🤔", label: "Thinking" },
  { key: "eyes", emoji: "👀", label: "Eyes" },
  { key: "raised_hands", emoji: "🙌", label: "Raised hands" },
  { key: "clap", emoji: "👏", label: "Clapping" },
  { key: "fire", emoji: "🔥", label: "Fire" },
  { key: "hundred", emoji: "💯", label: "100" },
  { key: "check", emoji: "✅", label: "Check" },
  { key: "pray", emoji: "🙏", label: "Thank you" },
  { key: "wow", emoji: "😮", label: "Wow" },
  { key: "sad", emoji: "😢", label: "Sad" },
  { key: "heart_eyes", emoji: "😍", label: "Love it" },
  { key: "handshake", emoji: "🤝", label: "Handshake" },
  { key: "bulb", emoji: "💡", label: "Idea" },
  { key: "rocket", emoji: "🚀", label: "Rocket" },
  { key: "coffee", emoji: "☕", label: "Coffee" },
  { key: "pizza", emoji: "🍕", label: "Pizza" },
  { key: "wave", emoji: "👋", label: "Wave" },
  { key: "star", emoji: "⭐", label: "Star" },
  { key: "sparkles", emoji: "✨", label: "Sparkles" },
  { key: "sweat_smile", emoji: "😅", label: "Phew" },
] as const;

export type CommunityReaction = (typeof COMMUNITY_REACTIONS)[number];
export type CommunityReactionKey = CommunityReaction["key"];

/** How many of `COMMUNITY_REACTIONS` make the quick row. */
export const QUICK_REACTION_COUNT = 6;

export const QUICK_REACTIONS = COMMUNITY_REACTIONS.slice(0, QUICK_REACTION_COUNT);

/** Between the uid and the emoji key in a reaction's document id. */
export const REACTION_ID_SEPARATOR = "__";

/** The emoji a reaction doc from before T498 carries (one thumb per person). */
export const LEGACY_REACTION_EMOJI = "👍";

const REACTION_BY_EMOJI = new Map<string, CommunityReaction>(
  COMMUNITY_REACTIONS.map((r) => [r.emoji, r]),
);

/** The allowlisted reaction for an emoji, or undefined if it is not on the list. */
export function reactionForEmoji(emoji: string): CommunityReaction | undefined {
  return REACTION_BY_EMOJI.get(emoji);
}

/** Build 4's short name for an emoji (`heart` for ❤️), or undefined. */
const LEGACY_EMOJI_BY_KEY = new Map<string, string>(
  COMMUNITY_REACTIONS.map((r) => [r.key, r.emoji]),
);

/** The emoji a build 4 key stands for (`thumbsup` → 👍), or undefined. */
export function legacyReactionEmoji(key: string): string | undefined {
  return LEGACY_EMOJI_BY_KEY.get(key);
}

/**
 * `{uid}__{key}`: one document per person per emoji, where the key is the
 * emoji's code points (`emojiKey`, T505). Undefined for anything that is not
 * one emoji, which the rules would refuse. A second tap is the same document.
 *
 * Build 4 wrote the short names from `COMMUNITY_REACTIONS` instead
 * (`u1__thumbsup`); those still read and still pass the rules.
 */
export function reactionDocId(uid: string, emoji: string): string | undefined {
  const e = canonicalReactionEmoji(emoji);
  return isReactionEmoji(e) ? `${uid}${REACTION_ID_SEPARATOR}${emojiKey(e)}` : undefined;
}

/** Build 4's id for an emoji on its list, kept for tests and old data. */
export function legacyReactionDocId(uid: string, emoji: string): string | undefined {
  const r = reactionForEmoji(emoji);
  return r ? `${uid}${REACTION_ID_SEPARATOR}${r.key}` : undefined;
}

/**
 * The emoji a reaction document stands for, or undefined if it should not
 * count. Shared by the app and the `reactionCount` trigger, because the rules
 * cannot prove that a key spells its emoji.
 *
 * - `{uid}__{hex}` (build 5): the key must spell `emoji` exactly.
 * - `{uid}__{name}` (build 4): the emoji its name stands for.
 * - a bare uid (before T498): `emoji` if it is one, else 👍.
 */
export function reactionDocEmoji(docId: string, emoji: unknown): string | undefined {
  const at = docId.indexOf(REACTION_ID_SEPARATOR);
  if (at < 0) return isReactionEmoji(emoji) ? emoji : LEGACY_REACTION_EMOJI;
  const key = docId.slice(at + REACTION_ID_SEPARATOR.length);
  const legacy = legacyReactionEmoji(key);
  if (legacy) return legacy;
  if (!isReactionEmoji(emoji)) return undefined;
  return emojiFromKey(key) === emoji ? emoji : undefined;
}

/** The body of `function reactionKeys()` in `firestore.rules`: emoji to key. */
export function reactionKeysRulesMap(): string {
  return `{${COMMUNITY_REACTIONS.map((r) => `'${r.emoji}': '${r.key}'`).join(", ")}}`;
}
