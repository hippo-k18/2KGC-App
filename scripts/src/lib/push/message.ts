import type { Firestore } from 'firebase-admin/firestore';

import {
  COLLECTIONS,
  SUBCOLLECTIONS,
  isDeletedUser,
  isThreadParticipant,
  messagePushBody,
  type MessageDoc,
  type ThreadDoc,
  type UserDoc,
} from '@kgc/shared';

import { tickWindow, toMillis, type WindowCounterDoc } from '../rate-limit.js';
import type { ApnsClient } from './apns.js';
import { sendPush, type FcmSender, type PushOutcome } from './send.js';

/**
 * The push for a direct message (T562), asked for by the sender's app right
 * after its send lands: `POST /api/push/message` on www with the ID token.
 *
 * The app only names the message. Everything that decides whether a push
 * goes, and what it says, is read here from Firestore:
 *  - the caller is a participant of the thread, read from `participantIds`
 *    (never from the thread id);
 *  - the message exists, was written by the caller, is not hidden, and is
 *    recent, so an old message cannot be pushed again later;
 *  - each recipient has not blocked the caller and left "Messages" on;
 *  - the `pushLog` id is the message id, so a retried ping is one push;
 *  - at most `MAX_PER_WINDOW` pushes per sender per ten minutes.
 */

export const MESSAGE_MAX_AGE_MS = 10 * 60_000;
export const MAX_PER_WINDOW = 30;
export const WINDOW_MS = 10 * 60_000;
const ID = /^[A-Za-z0-9_-]{1,200}$/;

export type MessagePushResult =
  | { ok: true; outcome: PushOutcome | null; detail: string }
  | { ok: false; status: 400 | 403 | 404 | 429; error: string };

export async function messagePush(
  db: Firestore,
  input: {
    eventId: string;
    callerUid: string;
    threadId: unknown;
    messageId: unknown;
    now?: () => Date;
    apns?: ApnsClient | null;
    fcm?: FcmSender | null;
    env?: Record<string, string | undefined>;
  },
): Promise<MessagePushResult> {
  const now = input.now ?? (() => new Date());
  const { threadId, messageId, callerUid } = input;
  if (typeof threadId !== 'string' || typeof messageId !== 'string' || !ID.test(threadId) || !ID.test(messageId)) {
    return { ok: false, status: 400, error: 'invalid-argument' };
  }

  const threadRef = db.collection(COLLECTIONS.threads).doc(threadId);
  const [threadSnap, messageSnap] = await Promise.all([
    threadRef.get(),
    threadRef.collection(SUBCOLLECTIONS.messages).doc(messageId).get(),
  ]);
  const thread = threadSnap.data() as ThreadDoc | undefined;
  if (!thread || thread.eventId !== input.eventId) return { ok: false, status: 404, error: 'not-found' };
  if (!isThreadParticipant(thread.participantIds, callerUid)) return { ok: false, status: 403, error: 'permission-denied' };

  const message = messageSnap.data() as MessageDoc | undefined;
  if (!message) return { ok: false, status: 404, error: 'not-found' };
  if (message.senderId !== callerUid) return { ok: false, status: 403, error: 'permission-denied' };
  if (message.hidden) return { ok: true, outcome: null, detail: 'hidden' };
  const sentAt = message.sentAt ? toMillis(message.sentAt as unknown as Date) : 0;
  if (!sentAt || now().getTime() - sentAt > MESSAGE_MAX_AGE_MS) {
    return { ok: true, outcome: null, detail: 'too old' };
  }

  const recipients = thread.participantIds.filter((p) => p !== callerUid && !isDeletedUser(p));
  if (recipients.length === 0) return { ok: true, outcome: null, detail: 'nobody to tell' };

  // Blocked: the blocked person is never told, so the block is simply honoured.
  const blockSnaps = await Promise.all(
    recipients.map((r) => db.collection(COLLECTIONS.users).doc(r).collection(SUBCOLLECTIONS.blocks).doc(callerUid).get()),
  );
  const audience = recipients.filter((_, i) => !blockSnaps[i].exists);
  if (audience.length === 0) return { ok: true, outcome: null, detail: 'blocked' };

  const capRef = db.collection(COLLECTIONS.rateLimits).doc(`msgPush_${callerUid}`);
  const allowed = await db.runTransaction(async (tx) => {
    const cur = (await tx.get(capRef)).data() as WindowCounterDoc | undefined;
    const next = tickWindow(cur, 'message-push', now(), WINDOW_MS, MAX_PER_WINDOW);
    if (!next) return false;
    tx.set(capRef, next);
    return true;
  });
  if (!allowed) return { ok: false, status: 429, error: 'resource-exhausted' };

  const sender = (await db.collection(COLLECTIONS.users).doc(callerUid).get()).data() as UserDoc | undefined;
  const outcome = await sendPush(db, {
    eventId: input.eventId,
    kind: 'message',
    refId: threadId,
    logId: `msg_${messageId}`,
    audience: { uids: audience },
    message: {
      category: 'messages',
      title: sender?.name?.trim() || 'New message',
      body: messagePushBody(message.body ?? ''),
      href: `/messages/${threadId}`,
      group: `thread-${threadId}`.slice(0, 64),
    },
    apns: input.apns,
    fcm: input.fcm,
    env: input.env,
    now: input.now,
  });
  return { ok: true, outcome, detail: outcome.detail };
}
