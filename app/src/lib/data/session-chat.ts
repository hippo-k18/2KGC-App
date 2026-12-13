import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Timestamp,
  collection,
  doc,
  getDoc,
  limit,
  orderBy,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';

import {
  CHAT_PAGE_SIZE,
  COLLECTIONS,
  EVENT_ID,
  SUBCOLLECTIONS,
  chatBodyProblem,
  isChatMuted,
  nextChatLimit,
  type ChatBadge,
  type ChatLimitState,
  type SessionChatMuteDoc,
} from '@kgc/shared';

import { useAuth } from '@/lib/auth/auth-provider';
import { getDb } from '@/lib/firebase/client';
import type { DirectoryEntry } from '@/lib/data/directory';
import { useCollection } from '@/lib/data/use-collection';
import { useDocument } from '@/lib/data/use-document';

/**
 * Session chat (T555): the live text chat beside a session, next to Q&A and
 * polls. Rules, limits and the reasoning are in `firestore.rules` and
 * `packages/shared/src/session-chat.ts`.
 */
export interface ChatMessage {
  id: string;
  authorId: string;
  body: string;
  badge?: ChatBadge;
  createdAtMs: number | null;
  /** Not yet confirmed by the server. */
  pending: boolean;
}

/**
 * The newest messages, newest first, live. The query must carry
 * `hidden == false`: the rules refuse a list without it, and it is what makes
 * a message an organizer hides disappear from every phone at once.
 */
export function useChatMessages(sessionId: string | undefined, enabled = true) {
  const { data, error, loading, retry } = useCollection<ChatMessage>(
    () =>
      sessionId && enabled
        ? query(
            collection(getDb(), COLLECTIONS.sessions, sessionId, SUBCOLLECTIONS.chat),
            where('hidden', '==', false),
            orderBy('createdAt', 'desc'),
            limit(CHAT_PAGE_SIZE),
          )
        : null,
    [sessionId, enabled],
    (id, d, meta) => ({
      id,
      authorId: String(d.authorId ?? ''),
      body: String(d.body ?? ''),
      badge: d.badge === 'organizer' || d.badge === 'speaker' ? d.badge : undefined,
      // A pending server timestamp reads as null until the server answers.
      createdAtMs: d.createdAt instanceof Timestamp ? d.createdAt.toMillis() : null,
      pending: meta.pending,
    }),
    // Pending (null time) first, then newest first.
    (a, b) => (b.createdAtMs ?? Number.MAX_SAFE_INTEGER) - (a.createdAtMs ?? Number.MAX_SAFE_INTEGER),
    { pendingWrites: true },
  );
  return { messages: data, error, loading, retry };
}

/** Am I muted in this session's chat? Read from my own mute document. */
export function useMyChatMute(sessionId: string | undefined) {
  const { user } = useAuth();
  const { data } = useDocument<Pick<SessionChatMuteDoc, 'all' | 'sessions'>>(
    () => (user && sessionId ? doc(getDb(), COLLECTIONS.sessionChatMutes, user.uid) : null),
    [user?.uid, sessionId],
    (_id, d) => ({ all: d?.all === true, sessions: Array.isArray(d?.sessions) ? d.sessions : [] }),
  );
  return sessionId ? isChatMuted(data, sessionId) : false;
}

export type SendResult = { ok: true } | { ok: false; message: string };

/** The badge my token entitles me to, if any. Organizer wins over speaker. */
export function myChatBadge(roles: readonly string[] | undefined): ChatBadge | undefined {
  if (roles?.includes('organizer')) return 'organizer';
  if (roles?.includes('speaker')) return 'speaker';
  return undefined;
}

/**
 * Sends one message: the message and my `sessionChatLimits` document in one
 * batch, as the rules require. The limit document is read first so the next
 * count is the one the rules expect.
 */
export function useSendChatMessage(sessionId: string | undefined) {
  const { user } = useAuth();

  return useCallback(
    async (raw: string): Promise<SendResult> => {
      if (!user || !sessionId) return { ok: false, message: 'Sign in to chat.' };
      const problem = chatBodyProblem(raw);
      if (problem) return { ok: false, message: problem };
      const db = getDb();
      const limitRef = doc(db, COLLECTIONS.sessionChatLimits, user.uid);
      let prevDoc: { lastAt: Timestamp; windowStart: Timestamp; count: number } | null = null;
      try {
        const snap = await getDoc(limitRef);
        prevDoc = snap.exists()
          ? (snap.data() as { lastAt: Timestamp; windowStart: Timestamp; count: number })
          : null;
      } catch {
        prevDoc = null;
      }
      const prev: ChatLimitState | null = prevDoc
        ? {
            lastAtMs: prevDoc.lastAt?.toMillis?.() ?? 0,
            windowStartMs: prevDoc.windowStart?.toMillis?.() ?? 0,
            count: Number(prevDoc.count ?? 0),
          }
        : null;
      const plan = nextChatLimit(prev, Date.now());
      if (!plan.ok) {
        const s = Math.max(1, Math.ceil(plan.waitMs / 1000));
        return { ok: false, message: `Slow down a little. Try again in ${s} s.` };
      }
      const ref = doc(collection(db, COLLECTIONS.sessions, sessionId, SUBCOLLECTIONS.chat));
      // The badge comes from the token's roles, which the rules check again.
      const roles = await user
        .getIdTokenResult()
        .then((t) => (Array.isArray(t.claims.roles) ? (t.claims.roles as string[]) : []))
        .catch(() => [] as string[]);
      const badge = myChatBadge(roles);
      const attempt = (newWindow: boolean, count: number) => {
        const b = writeBatch(db);
        b.set(ref, {
          eventId: EVENT_ID,
          sessionId,
          authorId: user.uid,
          body: raw.trim(),
          ...(badge ? { badge } : {}),
          hidden: false,
          createdAt: serverTimestamp(),
        });
        b.set(limitRef, {
          lastAt: serverTimestamp(),
          windowStart: newWindow || !prevDoc ? serverTimestamp() : prevDoc.windowStart,
          count,
          lastId: ref.id,
          lastSessionId: sessionId,
        });
        return b.commit();
      };
      try {
        await attempt(plan.newWindow, plan.count);
        return { ok: true };
      } catch (e) {
        // The phone's clock and the server's can disagree about whether the
        // minute is up. One retry with the other reading, then give up.
        if (prevDoc && plan.newWindow) {
          try {
            await attempt(false, prevDoc.count + 1);
            return { ok: true };
          } catch {
            /* fall through */
          }
        }
        console.warn('[chat] send failed:', (e as Error).message);
        return { ok: false, message: 'That did not send. Wait a moment and try again.' };
      }
    },
    [user, sessionId],
  );
}

/**
 * Names for chat authors the community byline does not know. The byline reads
 * the People list, which shows the sample attendees until the organizers switch
 * it to real people, so a real attendee's chat line would read "Attendee". This
 * reads each unknown author's own `directory/{uid}` entry, once per author per
 * screen. A person hidden from the directory has no entry and stays "Attendee".
 */
export function useChatAuthorEntries(uids: readonly string[]): ReadonlyMap<string, DirectoryEntry> {
  const [found, setFound] = useState<ReadonlyMap<string, DirectoryEntry>>(new Map());
  const asked = useRef(new Set<string>());
  const key = [...new Set(uids)].sort().join(',');
  useEffect(() => {
    const wanted = key ? key.split(',').filter((u) => !asked.current.has(u)) : [];
    if (wanted.length === 0) return;
    for (const u of wanted) asked.current.add(u);
    let live = true;
    void Promise.all(
      wanted.map((u) =>
        getDoc(doc(getDb(), COLLECTIONS.directory, u)).then(
          (s) => (s.exists() ? ({ id: s.id, ...s.data() } as DirectoryEntry) : null),
          () => null,
        ),
      ),
    ).then((entries) => {
      if (!live) return;
      const got = entries.filter((e): e is DirectoryEntry => e !== null);
      if (got.length === 0) return;
      setFound((prev) => {
        const next = new Map(prev);
        for (const e of got) next.set(e.id, e);
        return next;
      });
    });
    return () => {
      live = false;
    };
  }, [key]);
  return found;
}
