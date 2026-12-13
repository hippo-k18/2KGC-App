'use server';

import { revalidatePath } from 'next/cache';
import { FieldValue } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID, isDeletedUser, SUBCOLLECTIONS, type ThreadDoc, type UserDoc } from '@kgc/shared';
import { appendAudit } from '@/lib/audit';
import { requireAccess } from '@/lib/auth';
import { runBulkMessage, type MessageState } from '@/lib/bulk-message';
import { db } from '@/lib/firestore';
import { recordError } from '@/lib/errors';
import { DESK_NAME, DESK_UID, deskThreadIdFor, ensureDeskDirectoryEntry } from '@/lib/messaging';
import { deskMessagePush } from '@/lib/push';
import { canUseDesk } from '@/lib/messaging-access';

/**
 * Messaging actions: the bulk send for Message Speakers and Message
 * Exhibitors, and the conference desk.
 *
 * ⚠️ Message Sponsors must not import this file. Next registers every export
 * of an imported actions module against the page, so a Sponsor manager who
 * can open Message Sponsors could run all of these (T525). That page has its
 * own sponsors-only action, and each action here checks its own role as well.
 */

/** Message Speakers and Message Exhibitors. See `lib/bulk-message.ts`. */
export async function sendBulkMessageAction(_prev: MessageState, formData: FormData): Promise<MessageState> {
  return runBulkMessage(formData);
}

// ---------------------------------------------------------------------------
// The conference desk — one direct message at a time
// ---------------------------------------------------------------------------

/**
 * Sending a direct message as the conference desk.
 *
 * The opposite risk profile to `sendBulkMessageAction` above, and the guards are
 * sized accordingly. A bulk email reaches forty-five people and cannot be
 * recalled, so it is defended by a typed count, a cooldown, a passphrase and a
 * test send. This reaches exactly one person, in an app they have open, and the
 * organizer is looking at the conversation while they type — so a second
 * passphrase prompt here would be friction bought with nothing, and would be
 * paid during the fifteen minutes when a speaker is stuck at JFK.
 *
 * What it does still do is refuse to write past the attendee's own privacy
 * switch, and record who sent it. See `lib/messaging.ts` for the whole argument
 * — the identity, the refusal to read other people's conversations, and why the
 * desk is one shared account rather than one per organizer.
 */

export interface DeskMessageState {
  ok?: boolean;
  message?: string;
  error?: string;
  /** Echoed back so a failed send does not blank what the organizer typed. */
  keep?: string;
}

/**
 * Long enough for "your session has moved to Bloomberg 165, the AV team will
 * meet you at the door at 14:30", short enough that nobody pastes a newsletter
 * into a chat window. `lastMessage` on the thread is truncated to 140 for the
 * inbox preview either way.
 */
const MAX_BODY = 2000;

export async function sendDeskMessageAction(
  _prev: DeskMessageState,
  formData: FormData,
): Promise<DeskMessageState> {
  const access = await requireAccess();
  const actor = access.email;
  if (!canUseDesk(access.roles)) {
    return { error: 'Your role cannot write as the conference desk. Nothing was sent.' };
  }

  const recipientUid = String(formData.get('recipientUid') ?? '').trim();
  const body = String(formData.get('body') ?? '').trim();

  if (!recipientUid) return { error: 'Choose somebody to message.', keep: body };
  // A thread whose other side deleted their account carries the marker, not a
  // person. There is nobody to deliver to, and the app closes its composer too.
  if (isDeletedUser(recipientUid)) {
    return { error: 'This person deleted their account. Nothing has been sent.', keep: body };
  }
  if (!body) return { error: 'The message is empty.', keep: body };
  if (body.length > MAX_BODY) {
    return {
      error: `That is ${body.length} characters, above the ${MAX_BODY} cap. A direct message is not the right instrument for something this long. Use Message Speakers.`,
      keep: body,
    };
  }

  /**
   * Re-checked here rather than trusted from the form, and against `users`
   * rather than the picker that rendered it.
   *
   * ⚠️ `messagingEnabled` is the attendee's own switch and **nothing enforces
   * it** — `firestore.rules` allows them to write the field and never reads it,
   * so this is the only thing standing between the switch and a message that
   * ignores it. A recipient who turned it off between the page load and the send
   * must not receive this, and the form's `recipientUid` is a value the browser
   * could have supplied for anybody at all.
   */
  const userDoc = await db().collection(COLLECTIONS.users).doc(recipientUid).get();
  if (!userDoc.exists) {
    return {
      error:
        'That person has no profile, so there is no inbox to deliver to. Somebody who has never opened the app can only be reached by email.',
      keep: body,
    };
  }
  const user = userDoc.data() as UserDoc;
  if (!user.messagingEnabled) {
    return {
      error: `${user.name || 'That attendee'} has turned off direct messages. Nothing has been sent. Their email address is on the Attendees screen.`,
      keep: body,
    };
  }

  // Built by concatenation in `@kgc/shared`. Nothing here or anywhere else
  // takes a thread id apart again.
  const threadId = deskThreadIdFor(recipientUid);
  const threadRef = db().collection(COLLECTIONS.threads).doc(threadId);
  let messageId = '';

  try {
    await ensureDeskDirectoryEntry();

    /**
     * The thread summary first, the message second.
     *
     * Not a stylistic ordering. The `messages` create rule proves membership
     * with a `get()` on the parent thread, and `get()` on a document that does
     * not exist returns null — so a message written into a thread that has not
     * been created yet is rejected as `permission-denied`. The Admin SDK is not
     * subject to that rule, but the *attendee's* reply is, and a thread whose
     * first message exists without the parent summary is a conversation they
     * cannot answer. `app/src/lib/data/messages.ts` solved this once already;
     * this is the same ordering for the same reason.
     */
    await threadRef.set(
      {
        eventId: EVENT_ID,
        participantIds: [DESK_UID, recipientUid].sort(),
        lastMessage: body.slice(0, 140),
        lastMessageAt: FieldValue.serverTimestamp(),
        lastSenderId: DESK_UID,
        /**
         * ⚠️ **Exactly the two participant keys, no more and no fewer.**
         * `metadataWriteIsSane()` in `firestore.rules` requires
         * `next.keys().hasOnly([me, other]) && hasAll([me, other])` on the
         * attendee's own writes. If the desk ever leaves a third key here — a
         * stale uid from a thread that changed hands, say — the attendee's next
         * reply is denied by the rules, and the symptom is a message bouncing
         * out of the composer in the app with nothing in this dashboard to
         * explain it.
         *
         * `increment` rather than read-then-write for the same reason the app
         * uses it: three messages sent in quick succession would all read the
         * same count and all write the same value, and two of them would vanish
         * from the badge.
         */
        unread: { [DESK_UID]: 0, [recipientUid]: FieldValue.increment(1) },
      },
      { merge: true },
    );

    messageId = (
      await threadRef.collection(SUBCOLLECTIONS.messages).add({
        senderId: DESK_UID,
        body,
        sentAt: FieldValue.serverTimestamp(),
      })
    ).id;
  } catch (err) {
    recordError('desk.message.send', err);
    return { error: 'The message could not be sent. Check the transaction log.', keep: body };
  }

  /**
   * The audit entry is the whole of the per-person accountability this design
   * has. Every organizer shares one desk identity, so the attendee sees "KGC
   * Conference Desk" and `senderId` records the desk — the only place the
   * question "which organizer wrote this?" can be answered is here. That makes
   * it load-bearing rather than routine, which is why the body is recorded and
   * not just the fact of a send.
   */
  await appendAudit({
    actor,
    action: 'desk.message.send',
    targetPath: `${COLLECTIONS.threads}/${threadId}`,
    targetId: threadId,
    before: {},
    after: { to: recipientUid, name: user.name ?? null, body },
  });

  // The push (T562). Their "Messages" switch on Me › Notifications decides.
  const pushNote = (
    await deskMessagePush({ threadId, messageId, recipientUid, senderName: DESK_NAME, body })
  ).detail;

  revalidatePath('/messaging');
  revalidatePath(`/messaging/${threadId}`);

  return {
    ok: true,
    message: `Sent to ${user.name || 'them'}. It is in their app now.${pushNote ? ` ${pushNote}` : ''}`,
  };
}

/**
 * Clear the desk's own unread count on a thread.
 *
 * A dot path, so the attendee's side is untouched whatever it was when this
 * page was last rendered — the same shape `markThreadRead` uses in the app, and
 * the reason the rules can allow both sides to write one map.
 *
 * Membership is verified from `participantIds` on the document before writing.
 * The Admin SDK would happily zero a counter on a conversation between two
 * attendees, and a thread id arriving from a URL is not evidence of anything.
 */
export async function markDeskThreadReadAction(threadId: string): Promise<void> {
  const access = await requireAccess();
  if (!canUseDesk(access.roles)) return;

  try {
    const ref = db().collection(COLLECTIONS.threads).doc(threadId);
    const doc = await ref.get();
    if (!doc.exists) return;

    const thread = doc.data() as ThreadDoc;
    if (!thread.participantIds?.includes(DESK_UID)) return;
    if ((thread.unread?.[DESK_UID] ?? 0) === 0) return;

    await ref.update({ [`unread.${DESK_UID}`]: 0 });
  } catch (err) {
    // Failing to clear a badge must never stop an organizer reading the thread.
    recordError('desk.message.read', err);
    return;
  }

  revalidatePath('/messaging');
}
