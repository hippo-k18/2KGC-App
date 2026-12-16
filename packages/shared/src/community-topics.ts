/**
 * Community topics (T541): the boards people file their posts under.
 *
 * ── Topics come from people ─────────────────────────────────────────────────
 *
 * There is no built-in list (owner, 2026-12-07: "let people just type the
 * topic themselves"). A person types a topic in the composer, existing topics
 * that match are offered as they type, and a topic nobody has used yet is
 * created when they post. A post may have no topic at all, in which case it is
 * in the feed and in no topic. The organizers' announcements stay the one
 * pinned board, and organizers can pin, rename, hide and delete any topic on
 * the dashboard.
 *
 * ── One topic per name ──────────────────────────────────────────────────────
 *
 * A topic's document id is its key: the title lower-cased, every run of
 * characters other than a-z and 0-9 turned into one hyphen, hyphens trimmed
 * from the ends (`topicKey`). "GraphRAG", "graphrag " and "GRAPHRAG" are the
 * same document, so two people who type the same thing cannot make two topics:
 * the second one's create is refused because the id is taken, and the
 * composer had already offered them the first. `firestore.rules` computes the
 * same key from the title and refuses any other id.
 *
 * ── The daily limit ─────────────────────────────────────────────────────────
 *
 * `communityTopicQuota/{uid}` holds `{ day, count, lastTopicId }`. Creating a
 * topic moves it in the same batch, and the rules require both halves: the
 * topic must be the quota's `lastTopicId`, and the quota's count may only go
 * up by one, to at most `TOPICS_PER_DAY`, on today's UTC day. Deleting an
 * empty topic does not give the slot back.
 *
 * ── Old posts ───────────────────────────────────────────────────────────────
 *
 * Before T541 a post's `category` was one of six fixed ids. Those posts stay
 * where they are and read as posts with no topic, unless somebody makes a
 * topic whose key happens to be that id ("Jobs" is `jobs`), in which case they
 * join it. See `LEGACY_CATEGORY_IDS`.
 */

export const TOPIC_TITLE_MIN = 3;
export const TOPIC_TITLE_MAX = 60;
/** The shortest key: "R&D" (key `r-d`) is a topic, "C++" (key `c`) is not. */
export const TOPIC_KEY_MIN = 2;
export const TOPIC_DESCRIPTION_MAX = 140;
/** Topics one person may create per UTC day. `firestore.rules` holds the same number. */
export const TOPICS_PER_DAY = 5;

/**
 * The six category ids older builds still post under. The rules let a post
 * name one of these without moving a topic's counter, because those builds do
 * not know topics exist.
 */
export const LEGACY_CATEGORY_IDS = [
  "meetup",
  "ride-share",
  "jobs",
  "questions",
  "lost-and-found",
  "ice-breakers",
] as const;

const DAY_MS = 86_400_000;

/** Days since the epoch, in UTC: the rules' `request.time.toMillis() / 86400000`. */
export function utcDayIndex(ms: number): number {
  return Math.floor(ms / DAY_MS);
}

/** The title as it is stored: trimmed, inner runs of spaces collapsed. */
export function normaliseTopicTitle(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

/**
 * The topic's document id. Must match `topicKey()` in `firestore.rules`:
 * `title.lower().replace('[^a-z0-9]+', '-').replace('^-+|-+$', '')`.
 */
export function topicKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Words a topic title may not contain, so nobody can open a topic that reads
 * as if the organizers run it. The same pattern is in `firestore.rules`
 * (`topicTitleOk`); `tests/rules/community-topics.test.ts` pins the copy.
 */
export const TOPIC_RESERVED_PATTERN =
  ".*(organi[sz]er|official|announcement|kgc team|admin|moderator|staff).*";

/** Why a title cannot be a new topic, or null when it can. The rules' checks, in words. */
export function topicTitleProblem(raw: string): string | null {
  const title = normaliseTopicTitle(raw);
  if (title.length < TOPIC_TITLE_MIN) return `Use at least ${TOPIC_TITLE_MIN} characters.`;
  if (title.length > TOPIC_TITLE_MAX) return `Use ${TOPIC_TITLE_MAX} characters or fewer.`;
  if (topicKey(title).length < TOPIC_KEY_MIN) return "Use at least two letters or numbers.";
  if (new RegExp(`^${TOPIC_RESERVED_PATTERN}$`).test(title.toLowerCase())) {
    return "That name is kept for the organizers. Try another.";
  }
  return null;
}

/** A topic as the app and the dashboard read it, with times as millis. */
export interface TopicRecord {
  id: string;
  title: string;
  description?: string;
  /** Who created it. Absent only on a topic an organizer made by hand. */
  createdBy?: string;
  status: "visible" | "hidden" | "removed";
  pinned: boolean;
  createdAt: number;
  /** Millis of the newest post the topic knows about, or 0. */
  lastPostAt: number;
  postCount: number;
  /** True for a topic kept only on this phone (sample mode). */
  local?: boolean;
  /** True for a bundled sample topic or one kept on this phone. */
  sample?: boolean;
}

/**
 * The topics to list: one per key, visible only. Where a real topic and a
 * sample one share a key, the real one wins, so a post goes where everybody
 * can read it.
 */
export function mergeTopics(...sources: readonly (readonly TopicRecord[])[]): TopicRecord[] {
  const byKey = new Map<string, TopicRecord>();
  for (const list of sources) {
    for (const t of list) {
      if (t.status !== "visible") continue;
      const key = topicKey(t.title) || t.id;
      const had = byKey.get(key);
      if (!had || (had.sample && !t.sample)) byKey.set(key, t);
    }
  }
  return [...byKey.values()];
}

/** When a topic was last active: its newest post, or its creation. */
export function topicActivity(t: TopicRecord, newestPostMs = 0): number {
  return Math.max(t.createdAt, t.lastPostAt, newestPostMs);
}

/** Pinned first, then by recent activity, newest first, then by title. */
export function sortTopics(
  topics: readonly TopicRecord[],
  newestPost: ReadonlyMap<string, number> = new Map(),
): TopicRecord[] {
  return [...topics].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const act =
      topicActivity(b, newestPost.get(b.id) ?? 0) - topicActivity(a, newestPost.get(a.id) ?? 0);
    return act || a.title.localeCompare(b.title);
  });
}

/** Topics whose title or description contains every word of `query`, case-insensitive. */
export function searchTopics(topics: readonly TopicRecord[], query: string): TopicRecord[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...topics];
  return topics.filter((t) => {
    const hay = `${t.title} ${t.description ?? ""}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/**
 * What the composer's Topic field offers while somebody types: topics whose
 * title contains what they typed, or whose key matches it, best first (an
 * exact match, then a title that starts with it, then the rest, each by
 * activity). Case and spacing are ignored.
 */
export function suggestTopics(
  topics: readonly TopicRecord[],
  typed: string,
  max = 5,
): TopicRecord[] {
  const text = normaliseTopicTitle(typed).toLowerCase();
  const key = topicKey(typed);
  if (!text) return [];
  const rank = (t: TopicRecord) => {
    const title = t.title.toLowerCase();
    if (title === text || (key && topicKey(t.title) === key)) return 0;
    if (title.startsWith(text)) return 1;
    if (title.includes(text) || (key.length >= TOPIC_KEY_MIN && topicKey(t.title).includes(key))) return 2;
    return 3;
  };
  return sortTopics(topics)
    .map((t) => ({ t, r: rank(t) }))
    .filter((x) => x.r < 3)
    .sort((a, b) => a.r - b.r)
    .slice(0, max)
    .map((x) => x.t);
}

/**
 * What the composer does with the text in its Topic field when somebody posts.
 *
 * - empty: the post has no topic;
 * - the same key as a listed topic: that topic, whatever the casing typed;
 * - otherwise: a new topic with this title, or the reason it cannot be one.
 */
export type TopicChoice =
  | { kind: "none" }
  | { kind: "existing"; topic: TopicRecord }
  | { kind: "new"; id: string; title: string }
  | { kind: "invalid"; problem: string };

export function resolveTopicChoice(typed: string, topics: readonly TopicRecord[]): TopicChoice {
  const title = normaliseTopicTitle(typed);
  if (!title) return { kind: "none" };
  const key = topicKey(title);
  const hit =
    topics.find((t) => !t.sample && topicKey(t.title) === key) ??
    topics.find((t) => topicKey(t.title) === key) ??
    topics.find((t) => t.id === key);
  if (hit) return { kind: "existing", topic: hit };
  const problem = topicTitleProblem(title);
  if (problem) return { kind: "invalid", problem };
  return { kind: "new", id: key, title };
}

/**
 * The real topic that has taken a sample topic's place (T584). A sample topic
 * (bundled, or kept on a phone by an older build) leaves the merged list the
 * moment a real topic of the same name exists, which is what posting in it
 * now does. A screen still open on the sample id follows it here rather than
 * saying the topic was removed. `title` is the sample topic's title.
 */
export function realTopicReplacing(
  title: string | undefined,
  topics: readonly TopicRecord[],
): TopicRecord | undefined {
  const key = title ? topicKey(normaliseTopicTitle(title)) : "";
  if (!key) return undefined;
  return topics.find((t) => !t.sample && topicKey(t.title) === key);
}

/** The quota document after one more topic today. Same arithmetic as the rules. */
export function nextTopicQuota(
  current: { day?: unknown; count?: unknown } | null | undefined,
  day: number,
  topicId: string,
): { day: number; count: number; lastTopicId: string } | null {
  const sameDay = current?.day === day && typeof current?.count === "number";
  const count = sameDay ? (current!.count as number) + 1 : 1;
  if (count > TOPICS_PER_DAY) return null;
  return { day, count, lastTopicId: topicId };
}

/** May `uid` delete this topic from the app? Only its creator, and only while it is empty. */
export function canDeleteOwnTopic(t: TopicRecord, uid: string | undefined, postsSeen: number): boolean {
  return !!uid && t.createdBy === uid && t.postCount === 0 && postsSeen === 0;
}

/**
 * The topics a seeded board's posts imply (T541): one per distinct key, made
 * by whoever posted there first, when they did, with the post count and the
 * newest post time. The sample board and the Demo Conference seed both build
 * their topics this way, so no list is curated anywhere.
 */
export function topicsFromPosts(
  posts: readonly { topic?: string; authorId: string; atMs: number; id: string }[],
): { id: string; title: string; createdBy: string; createdAtMs: number; postCount: number; lastPostAtMs: number; lastPostId: string }[] {
  const byKey = new Map<
    string,
    { id: string; title: string; createdBy: string; createdAtMs: number; postCount: number; lastPostAtMs: number; lastPostId: string }
  >();
  for (const p of [...posts].sort((a, b) => a.atMs - b.atMs)) {
    if (!p.topic) continue;
    const title = normaliseTopicTitle(p.topic);
    const id = topicKey(title);
    const had = byKey.get(id);
    if (had) {
      had.postCount += 1;
      had.lastPostAtMs = p.atMs;
      had.lastPostId = p.id;
    } else {
      byKey.set(id, {
        id,
        title,
        createdBy: p.authorId,
        createdAtMs: p.atMs,
        postCount: 1,
        lastPostAtMs: p.atMs,
        lastPostId: p.id,
      });
    }
  }
  return [...byKey.values()];
}
