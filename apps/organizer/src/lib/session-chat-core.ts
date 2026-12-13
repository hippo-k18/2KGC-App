import type { ChatBadge } from '@kgc/shared';

/**
 * Session chat moderation (T555), the pure half: what a mute becomes after an
 * organizer presses a button, and how a page of raw chat documents becomes
 * rows a moderator can read. `session-chat.ts` does the reads and writes;
 * `session-chat-core.test.ts` pins this file.
 *
 * ── A mute is always written whole ──────────────────────────────────────────
 *
 * `sessionChatMutes/{uid}` carries `all` and `sessions`, and the rules read
 * both. Every write here names both, in full, rather than merging one of them
 * in (AGENTS.md gotcha 9): a merged `sessions` list cannot lose an entry, so an
 * unmute would say "Saved" and leave the person muted.
 */

export interface MuteState {
  all: boolean;
  sessions: string[];
}

export type MuteOp =
  | { kind: 'mute' | 'unmute'; scope: 'all' }
  | { kind: 'mute' | 'unmute'; scope: 'session'; sessionId: string };

/** The most single-session mutes one person can carry. Far past any real need. */
export const MUTE_SESSIONS_MAX = 500;

/** A stored mute read defensively: anything odd counts as not muted. */
export function readMute(raw: unknown): MuteState {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const sessions = Array.isArray(v.sessions)
    ? [...new Set(v.sessions.filter((s): s is string => typeof s === 'string' && s.length > 0))]
    : [];
  return { all: v.all === true, sessions };
}

/**
 * The mute after `op`.
 *
 * Muting everywhere keeps the single-session entries, so that lifting the
 * event-wide mute with "Unmute here" in one session leaves the others as they
 * were. "Unmute everywhere" is the full release: both cleared.
 */
export function applyMute(prev: MuteState | null, op: MuteOp): MuteState {
  const base = prev ?? { all: false, sessions: [] };
  const sessions = [...new Set(base.sessions)];
  if (op.scope === 'all') {
    return op.kind === 'mute' ? { all: true, sessions: sessions.sort() } : { all: false, sessions: [] };
  }
  const without = sessions.filter((s) => s !== op.sessionId);
  if (op.kind === 'unmute') return { all: base.all, sessions: without.sort() };
  return { all: base.all, sessions: [...without, op.sessionId].sort().slice(0, MUTE_SESSIONS_MAX) };
}

export function isMutedAnywhere(m: MuteState | null | undefined): boolean {
  return Boolean(m && (m.all || m.sessions.length > 0));
}

/** One chat message as the moderation page shows it. Plain data, safe for a client component. */
export interface ChatRow {
  id: string;
  authorId: string;
  authorName: string;
  badge: ChatBadge | null;
  body: string;
  hidden: boolean;
  /** ISO, or '' when the stored time is unreadable. */
  createdAt: string;
  hiddenAt: string;
  hiddenBy: string;
  mutedHere: boolean;
  mutedAll: boolean;
}

export interface RawChatMessage {
  id: string;
  data: Record<string, unknown>;
}

function isoOf(v: unknown): string {
  if (!v) return '';
  try {
    if (v instanceof Date) return v.toISOString();
    if (typeof v === 'object' && typeof (v as { toDate?: unknown }).toDate === 'function') {
      return (v as { toDate(): Date }).toDate().toISOString();
    }
    if (typeof v === 'string' || typeof v === 'number') {
      const d = new Date(v);
      return Number.isNaN(d.getTime()) ? '' : d.toISOString();
    }
  } catch {
    return '';
  }
  return '';
}

/**
 * Raw `sessions/{id}/chat` documents to rows, newest first, with names
 * resolved and each author's mute state for this session.
 */
export function toChatRows(
  messages: readonly RawChatMessage[],
  names: { get(uid: string): string | undefined },
  mutes: ReadonlyMap<string, MuteState>,
  sessionId: string,
): ChatRow[] {
  return messages
    .map(({ id, data }) => {
      const authorId = typeof data.authorId === 'string' ? data.authorId : '';
      const mute = mutes.get(authorId);
      const badge = data.badge === 'organizer' || data.badge === 'speaker' ? data.badge : null;
      return {
        id,
        authorId,
        authorName: names.get(authorId) ?? (authorId || 'Unknown'),
        badge,
        body: typeof data.body === 'string' ? data.body : '',
        hidden: data.hidden === true,
        createdAt: isoOf(data.createdAt),
        hiddenAt: isoOf(data.hiddenAt),
        hiddenBy: typeof data.hiddenBy === 'string' ? data.hiddenBy : '',
        mutedHere: Boolean(mute && mute.sessions.includes(sessionId)),
        mutedAll: Boolean(mute?.all),
      } satisfies ChatRow;
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || (a.id < b.id ? 1 : -1));
}

export const BADGE_LABEL: Record<ChatBadge, string> = {
  organizer: 'Organizer',
  speaker: 'Speaker',
};

/** "Every session", or the titles of the single sessions, for the muted list. */
export function muteScopeLabel(m: MuteState, titles: { get(id: string): string | undefined }): string {
  if (m.all) return 'Every session';
  return m.sessions.map((s) => titles.get(s) ?? s).join(', ');
}
