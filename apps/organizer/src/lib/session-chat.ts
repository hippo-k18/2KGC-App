import 'server-only';

import { FieldValue } from 'firebase-admin/firestore';
import {
  COLLECTIONS,
  EVENT_ID,
  SUBCOLLECTIONS,
  chatEnabledFor,
  type SessionDoc,
  type UserDoc,
} from '@kgc/shared';
import { appendAudit } from './audit';
import { db } from './firestore';
import {
  applyMute,
  isMutedAnywhere,
  readMute,
  toChatRows,
  type ChatRow,
  type MuteOp,
  type MuteState,
} from './session-chat-core';

/**
 * Session chat moderation (T555): reads and writes for Tools › Moderator
 * Tools › Session Chats. The arithmetic is in `session-chat-core.ts`.
 *
 * Messages are `sessions/{id}/chat/{messageId}`, written by the app under the
 * rules. Everything here is Admin SDK, so the rules do not apply to it; what
 * the app sees follows from the fields written: `hidden` takes a message out
 * of every attendee's chat at once, `chatEnabled: false` on the session closes
 * the chat, and `sessionChatMutes/{uid}` stops one person posting.
 *
 * Every write is audited with what it was before, like the community board.
 */

/** The most messages the moderation view loads for one session. */
export const CHAT_MODERATION_LIMIT = 300;

export interface ChatSessionRow {
  id: string;
  title: string;
  startsAtLocal: string;
  roomName: string;
  status: SessionDoc['status'];
  chatOn: boolean;
  messages: number;
  hidden: number;
  /** ISO of the newest message, or ''. */
  lastAt: string;
}

function iso(v: unknown): string {
  try {
    const d = (v as { toDate?: () => Date })?.toDate?.();
    return d ? d.toISOString() : '';
  } catch {
    return '';
  }
}

export async function userNames(): Promise<Map<string, string>> {
  const snap = await db().collection(COLLECTIONS.users).where('eventId', '==', EVENT_ID).get();
  return new Map(snap.docs.map((d) => [d.id, (d.data() as UserDoc).name || d.id]));
}

/**
 * Every session with its chat state and counts. Three small reads per
 * session (two `count()` aggregations and the newest message), which at
 * conference size is a few hundred cheap reads, on a page nobody polls.
 */
export async function listChatSessions(): Promise<ChatSessionRow[]> {
  const snap = await db().collection(COLLECTIONS.sessions).where('eventId', '==', EVENT_ID).get();
  const rows = await Promise.all(
    snap.docs.map(async (d) => {
      const s = d.data() as SessionDoc;
      const chat = d.ref.collection(SUBCOLLECTIONS.chat);
      const [all, hidden, last] = await Promise.all([
        chat.count().get(),
        chat.where('hidden', '==', true).count().get(),
        chat.orderBy('createdAt', 'desc').limit(1).get(),
      ]);
      return {
        id: d.id,
        title: s.title,
        startsAtLocal: s.startsAtLocal ?? '',
        roomName: s.roomName ?? '',
        status: s.status,
        chatOn: chatEnabledFor(s),
        messages: all.data().count,
        hidden: hidden.data().count,
        lastAt: last.empty ? '' : iso(last.docs[0].data().createdAt),
      } satisfies ChatSessionRow;
    }),
  );
  return rows.sort((a, b) => a.startsAtLocal.localeCompare(b.startsAtLocal) || a.title.localeCompare(b.title));
}

export async function listMutes(): Promise<Map<string, MuteState>> {
  const snap = await db().collection(COLLECTIONS.sessionChatMutes).where('eventId', '==', EVENT_ID).get();
  const out = new Map<string, MuteState>();
  for (const d of snap.docs) {
    const m = readMute(d.data());
    if (isMutedAnywhere(m)) out.set(d.id, m);
  }
  return out;
}

export interface SessionChatView {
  session: { id: string; title: string; startsAtLocal: string; roomName: string; chatOn: boolean; timeZone: string };
  rows: ChatRow[];
  /** True when there are more messages than were loaded. */
  truncated: boolean;
}

export async function readSessionChat(
  sessionId: string,
  names: Map<string, string>,
  mutes: Map<string, MuteState>,
): Promise<SessionChatView | null> {
  const ref = db().collection(COLLECTIONS.sessions).doc(sessionId);
  const [snap, chat] = await Promise.all([
    ref.get(),
    ref.collection(SUBCOLLECTIONS.chat).orderBy('createdAt', 'desc').limit(CHAT_MODERATION_LIMIT + 1).get(),
  ]);
  if (!snap.exists) return null;
  const s = snap.data() as SessionDoc;
  if (s.eventId !== EVENT_ID) return null;
  const docs = chat.docs.slice(0, CHAT_MODERATION_LIMIT);
  return {
    session: {
      id: snap.id,
      title: s.title,
      startsAtLocal: s.startsAtLocal ?? '',
      roomName: s.roomName ?? '',
      chatOn: chatEnabledFor(s),
      timeZone: s.timeZone,
    },
    rows: toChatRows(
      docs.map((d) => ({ id: d.id, data: d.data() })),
      names,
      mutes,
      sessionId,
    ),
    truncated: chat.docs.length > CHAT_MODERATION_LIMIT,
  };
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

function messageRef(sessionId: string, messageId: string) {
  return db().collection(COLLECTIONS.sessions).doc(sessionId).collection(SUBCOLLECTIONS.chat).doc(messageId);
}

/** Hide or unhide. Takes the decision, not a toggle, so a stale page cannot flip it the wrong way. */
export async function setMessageHidden(
  sessionId: string,
  messageId: string,
  hidden: boolean,
  actor: string,
): Promise<void> {
  const ref = messageRef(sessionId, messageId);
  const snap = await ref.get();
  if (!snap.exists) return;
  const was = snap.data()?.hidden === true;
  if (was === hidden) return;
  await ref.update(
    hidden
      ? { hidden: true, hiddenAt: new Date(), hiddenBy: actor }
      : { hidden: false, hiddenAt: FieldValue.delete(), hiddenBy: FieldValue.delete() },
  );
  await appendAudit({
    actor,
    action: hidden ? 'sessionChat.hide' : 'sessionChat.unhide',
    targetPath: ref.path,
    targetId: messageId,
    before: { hidden: was },
    after: { hidden, sessionId, authorId: snap.data()?.authorId ?? null },
  });
}

/** Deletes a message. The audit entry keeps the text and the author. */
export async function deleteMessage(sessionId: string, messageId: string, actor: string): Promise<void> {
  const ref = messageRef(sessionId, messageId);
  const snap = await ref.get();
  if (!snap.exists) return;
  await ref.delete();
  await appendAudit({
    actor,
    action: 'sessionChat.delete',
    targetPath: ref.path,
    targetId: messageId,
    before: { kind: 'chatMessage', ...snap.data() },
    after: { deleted: true },
  });
}

/**
 * Mutes or unmutes one person. The document is written whole, `all` and
 * `sessions` both, every time (AGENTS.md gotcha 9).
 */
export async function changeMute(uid: string, op: MuteOp, actor: string): Promise<void> {
  const ref = db().collection(COLLECTIONS.sessionChatMutes).doc(uid);
  const snap = await ref.get();
  const before = snap.exists ? readMute(snap.data()) : { all: false, sessions: [] };
  const after = applyMute(before, op);
  await ref.set({
    eventId: EVENT_ID,
    uid,
    all: after.all,
    sessions: after.sessions,
    updatedAt: new Date(),
    updatedBy: actor,
  });
  await appendAudit({
    actor,
    action: op.kind === 'mute' ? 'sessionChat.mute' : 'sessionChat.unmute',
    targetPath: ref.path,
    targetId: uid,
    before: { all: before.all, sessions: before.sessions },
    after: { all: after.all, sessions: after.sessions, scope: op.scope === 'all' ? 'all' : op.sessionId },
  });
}

/** Turns one session's chat on or off. On is written as `true`, which the app reads the same as absent. */
export async function setChatEnabled(sessionId: string, on: boolean, actor: string): Promise<void> {
  const ref = db().collection(COLLECTIONS.sessions).doc(sessionId);
  const snap = await ref.get();
  if (!snap.exists) return;
  const was = chatEnabledFor(snap.data() as SessionDoc);
  if (was === on) return;
  await ref.update({ chatEnabled: on, updatedAt: FieldValue.serverTimestamp() });
  await appendAudit({
    actor,
    action: on ? 'sessionChat.turnOn' : 'sessionChat.turnOff',
    targetPath: ref.path,
    targetId: sessionId,
    before: { chatEnabled: was },
    after: { chatEnabled: on },
  });
}
