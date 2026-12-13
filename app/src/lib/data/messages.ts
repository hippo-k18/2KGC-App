import { useMemo } from 'react';
import {
  collection,
  doc,
  increment,
  limitToLast,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';

import {
  COLLECTIONS,
  correspondentIn,
  EVENT_ID,
  SUBCOLLECTIONS,
  threadIdFor,
  threadPreview,
  type MessageDoc,
  type ThreadDoc,
  type WithId,
} from '@kgc/shared';

import { isFixtureId } from '@/data/demo/ids';
import { getDb } from '@/lib/firebase/client';
import { pingMessagePush } from '@/lib/push/message-ping';
import { useCollection } from '@/lib/data/use-collection';
import { runWrite, type WriteResult } from '@/lib/data/write';
import { updateSampleLocal, useSampleLocal } from '@/lib/data/sample-local';
import { addSampleMessage, sampleMessageDocs } from '@/lib/data/sample-local-core';
import { notePoints } from '@/lib/engagement/points-events';

export type Thread = WithId<ThreadDoc>;
export type Message = WithId<MessageDoc>;

/*
 * Whova caps direct messages at 100 per 24 hours, and copying that is worth
 * doing — but the constant that used to sit here did not do it. It was exported,
 * documented as a cap, and referenced by nothing: no rule, no client check, no
 * call site. Anyone reading it would have concluded the app was rate-limited.
 *
 * It cannot be enforced from a client at all. A counter the sender increments is
 * a counter the sender can decline to increment, and a rule cannot count a
 * sender's writes across a day without reading a document that only a server can
 * be trusted to maintain. So this belongs with the other Blaze-blocked work
 * rather than in a constant that reads as done.
 *
 * Restore it when there is a function to enforce it, next to the enforcement.
 */

/** How much of a conversation one listener carries. See `useMessages`. */
const MESSAGE_PAGE_SIZE = 50;

export function useThreads(uid: string | undefined) {
  const { data, error, loading, retry } = useCollection<Thread>(
    () =>
      query(
        collection(getDb(), COLLECTIONS.threads),
        where('participantIds', 'array-contains', uid ?? '_'),
        orderBy('lastMessageAt', 'desc'),
      ),
    [uid],
    (id, d) => ({ id, ...d }) as Thread,
  );
  return { threads: data, error, loading, retry };
}

/**
 * The tail of a conversation.
 *
 * Capped at the most recent 50: an unbounded listener on a growing
 * subcollection re-reads and re-renders the entire history on every message,
 * and a long-running thread would keep paying for it all week.
 *
 * ⚠️ `limitToLast` is sent to the server as the REVERSED query: `sentAt`
 * descending with a limit, flipped back on the device. So it needs the
 * DESCENDING single-field index on `messages.sentAt`. The override in
 * `firestore.indexes.json` used to keep only ascending, on the belief that
 * `limitToLast` avoided the descending index, and every conversation failed
 * with `failed-precondition` on both real projects ("Could not load this
 * conversation", T539). The emulator ignores indexes, so no local run showed
 * it. `index-coverage.test.ts` pins the index.
 *
 * TODO: this is a cap, not pagination. Scrolling back past 50 messages needs a
 * cursor (`endBefore` the oldest loaded doc) before a heavy thread loses
 * history.
 */
export function useMessages(threadId: string | undefined) {
  const { data, error, retry, status } = useCollection<Message>(
    () =>
      !threadId
        ? null
        : query(
        collection(getDb(), COLLECTIONS.threads, threadId ?? '_', SUBCOLLECTIONS.messages),
        orderBy('sentAt', 'asc'),
        limitToLast(MESSAGE_PAGE_SIZE),
      ),
    [threadId],
    (id, d) => ({ id, ...d }) as Message,
  );
  // An object, not a bare array. "Say hello to Priya" over a conversation the
  // server refused to send is the same lie an empty agenda was telling.
  // A message an organizer hid after a report is left out. The query cannot
  // filter it, because older messages have no `hidden` field at all.
  // `loading` keeps the "Say hello" invitation off screen until the first
  // snapshot says the conversation really is empty (T574).
  return {
    messages: (data ?? []).filter((m) => m.hidden !== true),
    loading: data === null && status === 'loading',
    error,
    retry,
  };
}

/**
 * Sends a message, creating the thread on first contact.
 *
 * The thread id is the two uids sorted and joined with `_`, so two people who
 * message each other simultaneously converge on one conversation instead of
 * creating two. Membership is *not* derivable from that id — uids here contain
 * the separator — so the rules read `participantIds` off the thread document.
 *
 * Thread summary and message go in ONE batch (T459). The rules tie the inbox
 * preview to a real message: `lastMessageId` must name a message created by
 * the same write, sent by you, whose body starts with `lastMessage`. Without
 * that, a participant could put any words in the other person's inbox row and
 * raise their badge with no message behind it. A batch also settles the
 * ordering problem this function used to work around: the `messages` rule
 * reads the thread with `getAfter`, so a first message to a new contact passes
 * even though its thread is created in the same commit, and neither half can
 * land without the other (the old summary-first sequence could leave a badge
 * for a message the rules then refused).
 *
 * The batch is queued like any other write when the network is down, and the
 * message id is minted on the device, so nothing here waits on a read.
 *
 * The preview is `threadPreview`, cut by code point so it never ends in half
 * an emoji; the rule accepts any honest prefix.
 */
/**
 * My side of a conversation with a sample person (T509), from this phone.
 * The sample person does not answer.
 */
export function useSampleMessages(to: string | undefined) {
  const { state, uid } = useSampleLocal();
  return useMemo(
    () => (to && isFixtureId(to) ? sampleMessageDocs(state, to, uid) : []),
    [state, to, uid],
  );
}

/**
 * Sends to anyone: a real person through `sendMessage`, a sample person onto
 * this phone only, never Firestore.
 */
export async function sendDirectMessage(
  from: string,
  to: string,
  body: string,
): Promise<WriteResult & { threadId: string }> {
  if (!isFixtureId(to)) return sendMessage(from, to, body);
  const threadId = threadIdFor(from, to);
  let id: string | null = null;
  await updateSampleLocal(from, (st) => {
    const r = addSampleMessage(st, to, body, Date.now());
    id = r.id;
    return r.state;
  });
  return id
    ? { ok: true, error: null, threadId }
    : { ok: false, error: new Error('Message not sent.'), threadId };
}

export async function sendMessage(
  from: string,
  to: string,
  body: string,
): Promise<WriteResult & { threadId: string }> {
  const threadId = threadIdFor(from, to);
  // A sample person (T503) is never written to Firestore as a participant.
  if (isFixtureId(to)) {
    return { ok: false, error: new Error('Sample people cannot be messaged.'), threadId };
  }
  const db = getDb();
  const threadRef = doc(db, COLLECTIONS.threads, threadId);
  const messageRef = doc(collection(threadRef, SUBCOLLECTIONS.messages));
  const text = body.trim();

  const batch = writeBatch(db);
  // `set(..., merge)` covers both cases: it creates the thread on first
  // contact and updates the summary afterwards. The rules allow both, because
  // `diff()` reports only the fields whose values actually change, and
  // `eventId`/`participantIds` are rewritten identically.
  //
  // `increment` rather than reading the map and writing it back: three messages
  // sent in quick succession all read 0 and all wrote 1, so two of them
  // disappeared from the badge. The nested value keeps the top-level key set to
  // `unread`, which is what the update rule allows.
  batch.set(
    threadRef,
    {
      eventId: EVENT_ID,
      participantIds: [from, to].sort(),
      lastMessage: threadPreview(text),
      lastMessageAt: serverTimestamp(),
      lastSenderId: from,
      lastMessageId: messageRef.id,
      unread: { [from]: 0, [to]: increment(1) },
    },
    { merge: true },
  );
  batch.set(messageRef, {
    senderId: from,
    body: text,
    sentAt: serverTimestamp(),
  });

  const queued = batch.commit();
  const result = await runWrite('send message', () => queued);
  if (result.ok) notePoints('message');
  // The push to the other person (T562), once the message is on the server.
  if (result.ok) pingMessagePush(threadId, messageRef.id);
  return { ...result, threadId };
}

/**
 * Clears your own unread count when you open a thread.
 *
 * A dot-path, so the other participant's count is untouched no matter what it
 * was when this device last saw the thread — and the rules still see a single
 * changed key, `unread`. Only meaningful once the thread document exists, so
 * callers should skip it while their own count is already zero rather than take
 * a `not-found` on a conversation that has never been written.
 */
export async function markThreadRead(threadId: string, uid: string): Promise<WriteResult> {
  return runWrite('mark thread read', () =>
    updateDoc(doc(getDb(), COLLECTIONS.threads, threadId), { [`unread.${uid}`]: 0 }),
  );
}

/**
 * Kept returning `uid` on a non-member because several screens render this
 * directly into a title; the shared `correspondentIn()` is the one that answers
 * honestly with `undefined`, and it is what decides membership here.
 */
export function otherParticipant(thread: Thread, uid: string): string {
  return correspondentIn(thread.participantIds, uid) ?? uid;
}

/**
 * The badge on Home, Me and the Messages button: unread messages across my
 * threads, leaving out people I blocked. `blocked` is required so no caller
 * can forget it: the inbox hides those threads, and a badge counting them
 * pointed at messages nobody could find (T230).
 */
export function totalUnread(
  threads: Thread[] | null,
  uid: string | undefined,
  blocked: ReadonlySet<string>,
): number {
  if (!threads || !uid) return 0;
  return threads.reduce(
    (sum, t) => (blocked.has(otherParticipant(t, uid)) ? sum : sum + (t.unread?.[uid] ?? 0)),
    0,
  );
}
