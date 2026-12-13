/**
 * Gamification (T555): points for taking part, and a leaderboard, the way
 * Whova's Leaderboard works.
 *
 * ── Who writes a score ──────────────────────────────────────────────────────
 *
 * Never the phone. A client that wrote its own points would win the board with
 * a debugger. The score is recomputed on the server from the documents the
 * actions already leave behind (posts, replies, reactions, questions, ballots,
 * chat messages, check-ins, exhibitor scans and passport stamps, direct
 * messages, saved contacts and accepted QR connections),
 * by `recomputeEngagement()` in `@kgc/scripts/src/lib/engagement.ts`, run by
 * the dashboard's `/api/cron/engagement` on a droplet timer. Recomputing from
 * the sources rather than adding to a running total makes every run
 * idempotent, takes a hidden post's points back, and lets an organizer change
 * a value and see the whole board follow.
 *
 * The phone only *predicts* points, for the toast after an action, from the
 * same values (`ENGAGEMENT_ACTIONS` and `settings/gamification`).
 *
 * ── Documents ───────────────────────────────────────────────────────────────
 *
 * - `settings/gamification`: `{ values: GamificationSettings }`, written by the
 *   dashboard, readable by every registered attendee.
 * - `engagementScores/{uid}`: `EngagementScoreDoc`, private to that person.
 * - `engagementBoard/{ENGAGEMENT_BOARD_DOC}`: `EngagementBoardDoc`, the public
 *   top 50 with names already resolved. People who opted out, who are hidden
 *   from the directory, or who are excluded as staff or speakers, are not on it.
 */
import type { Timestamp } from "./models.js";

export type EngagementAction =
  | "profileComplete"
  | "firstPost"
  | "post"
  | "reply"
  | "reaction"
  | "question"
  | "pollVote"
  | "chatMessage"
  | "checkIn"
  | "boothStamp"
  | "message"
  | "connection";

/** `once`: counted once ever. `daily`: at most `cap` counted per event-time day. */
export type CapKind = "once" | "daily";

export interface EngagementActionDef {
  key: EngagementAction;
  /** What the attendee reads in "How to earn points". */
  label: string;
  points: number;
  capKind: CapKind;
  /** For `daily`, the most actions counted in one day. Ignored for `once`. */
  cap: number;
}

/**
 * Whova-like defaults. Whova weights the things that help others most
 * (a complete profile, a post) above taps (a reaction), and caps the cheap
 * ones so the board rewards taking part rather than tapping.
 */
export const ENGAGEMENT_ACTIONS: readonly EngagementActionDef[] = [
  { key: "profileComplete", label: "Complete your profile", points: 50, capKind: "once", cap: 1 },
  { key: "firstPost", label: "Your first Community post", points: 30, capKind: "once", cap: 1 },
  { key: "post", label: "Post on Community", points: 10, capKind: "daily", cap: 5 },
  { key: "reply", label: "Reply to a post", points: 5, capKind: "daily", cap: 10 },
  { key: "reaction", label: "React to a post or reply", points: 1, capKind: "daily", cap: 20 },
  { key: "question", label: "Ask a session question", points: 5, capKind: "daily", cap: 10 },
  { key: "pollVote", label: "Vote in a session poll", points: 5, capKind: "daily", cap: 20 },
  { key: "chatMessage", label: "Chat in a session", points: 2, capKind: "daily", cap: 10 },
  { key: "checkIn", label: "Check in to the event or a session", points: 10, capKind: "daily", cap: 10 },
  { key: "boothStamp", label: "Visit an exhibitor booth", points: 10, capKind: "daily", cap: 20 },
  { key: "message", label: "Send a direct message", points: 2, capKind: "daily", cap: 10 },
  { key: "connection", label: "Save a contact", points: 5, capKind: "daily", cap: 10 },
];

export const ENGAGEMENT_ACTION_KEYS: readonly EngagementAction[] = ENGAGEMENT_ACTIONS.map((a) => a.key);

/** The one document inside `engagementBoard`. */
export const ENGAGEMENT_BOARD_DOC = "current";
/** How many people the public board lists. */
export const ENGAGEMENT_BOARD_SIZE = 50;
/** Most characters in the organizer's prizes text. */
export const ENGAGEMENT_PRIZES_MAX = 1000;
/** The highest value or cap an organizer may set for one action. */
export const ENGAGEMENT_MAX_POINTS = 1000;
export const ENGAGEMENT_MAX_CAP = 1000;

/** `settings/gamification.values`. */
export interface GamificationSettings {
  enabled: boolean;
  /** Per action. A missing key means the default. */
  points: Partial<Record<EngagementAction, number>>;
  caps: Partial<Record<EngagementAction, number>>;
  /** Shown in the app under the leaderboard. Plain text. */
  prizes: string;
  /** Leave organizers and team members off the board. */
  excludeStaff: boolean;
  /** Leave speakers off the board. */
  excludeSpeakers: boolean;
  /** Epoch ms. Actions before this do not count ("Reset scores"). 0 means never reset. */
  resetAtMs: number;
  /**
   * Epoch ms. When gamification was first switched on: the scoring window
   * opens here and earlier actions do not count. Set once by the dashboard
   * (T564). 0 means no lower bound but `resetAtMs`.
   */
  startsAtMs: number;
}

export const DEFAULT_GAMIFICATION: GamificationSettings = {
  enabled: false,
  points: {},
  caps: {},
  prizes: "",
  excludeStaff: true,
  excludeSpeakers: false,
  resetAtMs: 0,
  startsAtMs: 0,
};

function clampInt(v: unknown, max: number): number | undefined {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n)) return undefined;
  return Math.max(0, Math.min(max, Math.round(n)));
}

/** Reads `settings/gamification.values` defensively: anything odd falls back to the default. */
export function parseGamification(raw: unknown): GamificationSettings {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const points: Partial<Record<EngagementAction, number>> = {};
  const caps: Partial<Record<EngagementAction, number>> = {};
  const rawPoints = (v.points && typeof v.points === "object" ? v.points : {}) as Record<string, unknown>;
  const rawCaps = (v.caps && typeof v.caps === "object" ? v.caps : {}) as Record<string, unknown>;
  for (const key of ENGAGEMENT_ACTION_KEYS) {
    const p = clampInt(rawPoints[key], ENGAGEMENT_MAX_POINTS);
    if (p !== undefined) points[key] = p;
    const c = clampInt(rawCaps[key], ENGAGEMENT_MAX_CAP);
    if (c !== undefined) caps[key] = c;
  }
  return {
    enabled: v.enabled === true,
    points,
    caps,
    prizes: typeof v.prizes === "string" ? v.prizes.slice(0, ENGAGEMENT_PRIZES_MAX) : "",
    excludeStaff: v.excludeStaff === undefined ? DEFAULT_GAMIFICATION.excludeStaff : v.excludeStaff === true,
    excludeSpeakers: v.excludeSpeakers === true,
    resetAtMs: clampInt(v.resetAtMs, Number.MAX_SAFE_INTEGER) ?? 0,
    startsAtMs: clampInt(v.startsAtMs, Number.MAX_SAFE_INTEGER) ?? 0,
  };
}

/** The effective rules: defaults with the organizer's values laid over them. */
export function effectiveActions(settings: GamificationSettings): EngagementActionDef[] {
  return ENGAGEMENT_ACTIONS.map((a) => ({
    ...a,
    points: settings.points[a.key] ?? a.points,
    cap: a.capKind === "once" ? 1 : (settings.caps[a.key] ?? a.cap),
  }));
}

/** One thing somebody did, as the recompute reads it from a source document. */
export interface EngagementEvent {
  uid: string;
  action: EngagementAction;
  /** Epoch ms. */
  atMs: number;
}

export interface ScoreBreakdownEntry {
  /** Actions counted toward points (after caps). */
  counted: number;
  points: number;
}

export interface ComputedScore {
  uid: string;
  points: number;
  breakdown: Partial<Record<EngagementAction, ScoreBreakdownEntry>>;
  /** Counted actions on `today`, per action, so the phone can tell a capped action from one that pays. */
  today: Partial<Record<EngagementAction, number>>;
}

/** `YYYY-MM-DD` of an instant in a time zone. */
export function dayIn(atMs: number, timeZone: string): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(atMs));
}

/**
 * Scores from events. Pure: the same events and settings always give the same
 * scores, which is what makes the server recompute idempotent.
 *
 * Events before the scoring window (`scoringWindowStart`) are ignored, and so
 * are events dated later than `nowMs` (beyond a little clock skew): a date
 * from the future is never a real action (T568). `once` actions count the first only;
 * `daily` actions count up to the cap per day in `timeZone`. `today` is the
 * day of `nowMs`.
 */
/** Server clocks differ a little; a server-stamped action this far ahead of `nowMs` still counts. */
export const ENGAGEMENT_CLOCK_SKEW_MS = 2 * 60_000;

/** The first instant that counts: the later of the reset and the first switch-on. */
export function scoringWindowStart(settings: Pick<GamificationSettings, "resetAtMs" | "startsAtMs">): number {
  return Math.max(settings.resetAtMs || 0, settings.startsAtMs || 0);
}

export function computeScores(
  events: readonly EngagementEvent[],
  settings: GamificationSettings,
  timeZone: string,
  nowMs: number,
): Map<string, ComputedScore> {
  const defs = new Map(effectiveActions(settings).map((a) => [a.key, a]));
  const today = dayIn(nowMs, timeZone);
  // uid -> action -> day -> count (counted so far)
  const seen = new Map<string, Map<string, number>>();
  const out = new Map<string, ComputedScore>();
  const windowStart = scoringWindowStart(settings);
  const latest = nowMs + ENGAGEMENT_CLOCK_SKEW_MS;
  const sorted = [...events].sort((a, b) => a.atMs - b.atMs);
  for (const e of sorted) {
    if (!Number.isFinite(e.atMs) || e.atMs < windowStart || e.atMs > latest) continue;
    const def = defs.get(e.action);
    if (!def) continue;
    const day = def.capKind === "once" ? "once" : dayIn(e.atMs, timeZone);
    const key = `${e.action}|${day}`;
    let mine = seen.get(e.uid);
    if (!mine) seen.set(e.uid, (mine = new Map()));
    const n = mine.get(key) ?? 0;
    if (n >= def.cap) continue;
    mine.set(key, n + 1);
    let score = out.get(e.uid);
    if (!score) out.set(e.uid, (score = { uid: e.uid, points: 0, breakdown: {}, today: {} }));
    const entry = score.breakdown[e.action] ?? { counted: 0, points: 0 };
    entry.counted += 1;
    entry.points += def.points;
    score.breakdown[e.action] = entry;
    score.points += def.points;
    if (day === today) score.today[e.action] = (score.today[e.action] ?? 0) + 1;
  }
  return out;
}

/**
 * Ranks by points, highest first; ties share a rank (1, 2, 2, 4). The order
 * among a tie is by uid so two runs agree.
 */
export function rankScores<T extends { uid: string; points: number }>(scores: readonly T[]): (T & { rank: number })[] {
  const sorted = [...scores].filter((s) => s.points > 0).sort((a, b) => b.points - a.points || (a.uid < b.uid ? -1 : 1));
  let rank = 0;
  let prev = Number.NaN;
  return sorted.map((s, i) => {
    if (s.points !== prev) {
      rank = i + 1;
      prev = s.points;
    }
    return { ...s, rank };
  });
}

/**
 * What a profile needs to count as complete: a name, a title, a company and a
 * photo, plus either a short bio or at least one interest.
 */
export function isProfileComplete(p: {
  name?: string;
  title?: string;
  company?: string;
  photoURL?: string;
  bio?: string;
  interests?: string[];
}): boolean {
  const has = (s: unknown) => typeof s === "string" && s.trim().length > 0;
  return (
    has(p.name) &&
    has(p.title) &&
    has(p.company) &&
    has(p.photoURL) &&
    (has(p.bio) || (Array.isArray(p.interests) && p.interests.length > 0))
  );
}

/**
 * How many points an action is worth to this person right now, or 0 when it
 * earns nothing: gamification off, a `once` action already counted, or a
 * daily cap already reached. Used by the phone for the toast; the server is
 * the authority.
 */
export function predictPoints(
  action: EngagementAction,
  settings: GamificationSettings,
  score: Pick<EngagementScoreDoc, "breakdown" | "today" | "day"> | null,
  todayKey: string,
  pendingToday = 0,
): number {
  if (!settings.enabled) return 0;
  const def = effectiveActions(settings).find((a) => a.key === action);
  if (!def || def.points <= 0) return 0;
  if (def.capKind === "once") {
    return (score?.breakdown?.[action]?.counted ?? 0) + pendingToday > 0 ? 0 : def.points;
  }
  const countedToday = score && score.day === todayKey ? (score.today?.[action] ?? 0) : 0;
  return countedToday + pendingToday >= def.cap ? 0 : def.points;
}

/** `engagementScores/{uid}`. Private to that person; written by the server only. */
export interface EngagementScoreDoc {
  eventId: string;
  uid: string;
  points: number;
  /** Rank among everyone ranked, opted-out people included; null when excluded or at 0 points. */
  rank: number | null;
  /** How many people have a rank. */
  rankedCount: number;
  breakdown: Partial<Record<EngagementAction, ScoreBreakdownEntry>>;
  /** Counted actions on `day`. */
  today: Partial<Record<EngagementAction, number>>;
  /** `YYYY-MM-DD` in the event's time zone, the day `today` describes. */
  day: string;
  /** On the public board or not, and why not. */
  listed: boolean;
  unlistedReason?: "optedOut" | "hidden" | "staff" | "speaker";
  updatedAt: Timestamp | Date;
}

export interface EngagementBoardEntry {
  uid: string;
  rank: number;
  points: number;
  name: string;
  title?: string;
  company?: string;
  photoURL?: string;
}

/** `engagementBoard/current`. Readable by every registered attendee. */
export interface EngagementBoardDoc {
  eventId: string;
  enabled: boolean;
  entries: EngagementBoardEntry[];
  /** How many people have a rank at all. */
  rankedCount: number;
  prizes: string;
  updatedAt: Timestamp | Date;
}
