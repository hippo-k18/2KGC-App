/**
 * Session chat (T555): the live text chat beside a session or its stream, as
 * Whova has it next to Q&A and polls.
 *
 * Messages live at `sessions/{id}/chat/{messageId}`. `firestore.rules` holds
 * every limit below; this module states them once for the app, the dashboard
 * and the tests, and `session-chat.test.ts` pins the rules file to them.
 *
 * Who may read and post: anyone registered who may watch the live stream
 * (`streamTicketTypes` on the session, empty meaning every ticket), and
 * organizers always. Chat is on unless the session says `chatEnabled: false`.
 */
import type { Timestamp } from "./models.js";

/** The longest message, in characters. */
export const CHAT_MAX_LENGTH = 500;
/** At least this long between two messages from one person. */
export const CHAT_MIN_GAP_MS = 3_000;
/** At most `CHAT_WINDOW_MAX` messages in any `CHAT_WINDOW_MS`. */
export const CHAT_WINDOW_MS = 60_000;
export const CHAT_WINDOW_MAX = 20;
/** How many of the newest messages the app listens to. */
export const CHAT_PAGE_SIZE = 100;

/** The badge drawn beside a name. Only someone holding the role may carry it. */
export type ChatBadge = "organizer" | "speaker";

/** `sessions/{sessionId}/chat/{messageId}`. */
export interface SessionChatMessageDoc {
  eventId: string;
  sessionId: string;
  authorId: string;
  body: string;
  /** Absent for an attendee. */
  badge?: ChatBadge;
  /** Moderation. Created false; only organizers move it. */
  hidden: boolean;
  createdAt: Timestamp;
  hiddenAt?: Timestamp;
  /** The dashboard user or organizer uid who hid it. */
  hiddenBy?: string;
}

/**
 * `sessionChatLimits/{uid}`: the sender's own send counter, moved in the same
 * batch as each message. The rules refuse a message this write did not name.
 */
export interface SessionChatLimitDoc {
  lastAt: Timestamp;
  windowStart: Timestamp;
  count: number;
  lastId: string;
  lastSessionId: string;
}

/**
 * `sessionChatMutes/{uid}`: written by the dashboard only. `all` mutes the
 * person in every session chat; `sessions` lists single sessions.
 */
export interface SessionChatMuteDoc {
  eventId: string;
  uid: string;
  all: boolean;
  sessions: string[];
  updatedAt: Timestamp | Date;
  updatedBy?: string;
}

/** Is chat on for this session? Absent means on. */
export function chatEnabledFor(session: { chatEnabled?: boolean } | null | undefined): boolean {
  return session?.chatEnabled !== false;
}

/** Is this person muted in this session? */
export function isChatMuted(
  mute: Pick<SessionChatMuteDoc, "all" | "sessions"> | null | undefined,
  sessionId: string,
): boolean {
  if (!mute) return false;
  return mute.all === true || (Array.isArray(mute.sessions) && mute.sessions.includes(sessionId));
}

/** The message as it will be stored, or why it cannot be sent. */
export function chatBodyProblem(raw: string): string | null {
  const body = raw.trim();
  if (!body) return "Type a message first.";
  if (body.length > CHAT_MAX_LENGTH) return `Keep it under ${CHAT_MAX_LENGTH} characters.`;
  return null;
}

export interface ChatLimitState {
  lastAtMs: number;
  windowStartMs: number;
  count: number;
}

/**
 * The next limit document for a send at `nowMs`, or the number of
 * milliseconds to wait. Mirrors the `sessionChatLimits` rule exactly: a new
 * window when the old one has run its minute, otherwise the count up by one.
 */
export function nextChatLimit(
  prev: ChatLimitState | null,
  nowMs: number,
): { ok: true; newWindow: boolean; count: number } | { ok: false; waitMs: number } {
  if (!prev) return { ok: true, newWindow: true, count: 1 };
  const sinceLast = nowMs - prev.lastAtMs;
  if (sinceLast <= CHAT_MIN_GAP_MS) return { ok: false, waitMs: CHAT_MIN_GAP_MS - sinceLast + 1 };
  if (nowMs >= prev.windowStartMs + CHAT_WINDOW_MS) return { ok: true, newWindow: true, count: 1 };
  if (prev.count + 1 > CHAT_WINDOW_MAX) {
    return { ok: false, waitMs: prev.windowStartMs + CHAT_WINDOW_MS - nowMs };
  }
  return { ok: true, newWindow: false, count: prev.count + 1 };
}
