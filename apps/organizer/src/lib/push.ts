import 'server-only';

import { getMessaging } from 'firebase-admin/messaging';
import { EVENT_ID, SUBCOLLECTIONS, type PushMessage } from '@kgc/shared';
import { agendaChangePush } from '@kgc/scripts/src/lib/push/agenda';
import { sendPush, type FcmSender, type PushOutcome as SendOutcome } from '@kgc/scripts/src/lib/push/send';
import { recordError } from './errors';
import { db } from './firestore';

/**
 * Push from the dashboard (T562): announcements, agenda changes and desk
 * messages, each sent in the same server action that made the write.
 *
 * The sending itself is `@kgc/scripts/src/lib/push/`, shared with www (which
 * sends direct-message pushes): APNs over HTTP/2 with the .p8 key named by
 * `APNS_*`, audience by `users/{uid}/pushTokens`, the person's own switches on
 * Me › Notifications, dead tokens pruned and every send written to `pushLog`.
 * With no key configured each call logs what it would have sent and sends
 * nothing.
 *
 * ⚠️ Pointed at the emulator, nothing is sent even with a key present. The
 * audience is still worked out and reported, so a local run shows who would
 * have been reached without buzzing a real phone from a test.
 *
 * Each notification has one sender. `onSessionAgendaChange` and
 * `onAnnouncementCreate` (never deployed) write the in-app notice and send no
 * push.
 */

export interface PushOutcome {
  /** True only if at least one device accepted it. */
  wired: boolean;
  detail: string;
  recipients?: number;
  failed?: number;
}

function onEmulator(): boolean {
  return Boolean(process.env.FIRESTORE_EMULATOR_HOST);
}

/** Android, only with `PUSH_FCM=1` (no Play build yet). Uses this app's Admin SDK. */
const fcm: FcmSender = async (tokens: string[], msg: PushMessage) => {
  const res = await getMessaging().sendEach(
    tokens.map((token) => ({
      token,
      notification: { title: msg.title, body: msg.body },
      data: { href: msg.href, category: msg.category },
      android: { priority: 'high' as const, collapseKey: msg.collapseId },
    })),
  );
  return res.responses.map((r) => r.error?.code);
};

function outcome(r: SendOutcome): PushOutcome {
  return { wired: r.sent > 0, detail: r.detail, recipients: r.devices, failed: r.failed };
}

function sendOpts() {
  return onEmulator() ? { apns: null, fcm: null } : { fcm };
}

/**
 * An announcement, to every phone whose owner left "Announcements" on, or only
 * to the chosen group's phones for a targeted one (T569). One push per
 * announcement: the `pushLog` id makes a retried scheduled send a no-op.
 */
export async function announcementPush(args: {
  announcementId: string;
  title: string;
  body?: string;
  /**
   * A targeted announcement's audience (T569): these app accounts only, each
   * still filtered by their own "Announcements" switch. Absent means everyone.
   */
  uids?: readonly string[];
}): Promise<PushOutcome> {
  try {
    const r = await sendPush(db(), {
      eventId: EVENT_ID,
      kind: 'announcement',
      refId: args.announcementId,
      logId: `ann_${args.announcementId}`,
      audience: args.uids ? { uids: [...args.uids] } : 'everyone',
      message: {
        category: 'announcements',
        title: args.title,
        body: args.body ?? '',
        href: '/community/announcements',
        group: 'announcements',
      },
      ...sendOpts(),
    });
    return outcome(r);
  } catch (err) {
    recordError('push.announcement', err);
    return { wired: false, detail: 'The push could not be sent.' };
  }
}

/** Everyone with this session on their schedule. */
export async function sessionSavers(sessionId: string): Promise<string[]> {
  const saved = await db().collectionGroup(SUBCOLLECTIONS.savedSessions).where('sessionId', '==', sessionId).get();
  return [
    ...new Set(saved.docs.map((d) => d.ref.parent.parent?.id).filter((v): v is string => Boolean(v))),
  ];
}

/**
 * A room, time or day change, or a cancellation, to the phones of everyone who
 * saved the session and left "Schedule changes" on, with the coalescing and
 * bulk-edit breaker in `agenda.ts`. Their running Live Activities are rebuilt
 * and pushed too.
 */
export async function agendaPush(args: {
  sessionId: string;
  title: string;
  changed: string[];
  cancelled: boolean;
  roomName?: string | null;
}): Promise<PushOutcome> {
  try {
    const saverUids = await sessionSavers(args.sessionId);
    if (saverUids.length === 0) return { wired: false, detail: '' };
    const r = await agendaChangePush(db(), {
      eventId: EVENT_ID,
      ...args,
      saverUids,
      ...(onEmulator() ? { apns: null } : {}),
    });
    return { wired: (r.push?.sent ?? 0) > 0, detail: r.detail, recipients: r.push?.devices };
  } catch (err) {
    recordError('push.agenda', err);
    return { wired: false, detail: 'The push could not be sent.' };
  }
}

/** A message from the conference desk, to the one person it was written to. */
export async function deskMessagePush(args: {
  threadId: string;
  messageId: string;
  recipientUid: string;
  senderName: string;
  body: string;
}): Promise<PushOutcome> {
  try {
    const r = await sendPush(db(), {
      eventId: EVENT_ID,
      kind: 'desk-message',
      refId: args.threadId,
      logId: `desk_${args.messageId}`,
      audience: { uids: [args.recipientUid] },
      message: {
        category: 'messages',
        title: args.senderName,
        body: args.body,
        href: `/messages/${args.threadId}`,
        group: `thread-${args.threadId}`.slice(0, 64),
      },
      ...sendOpts(),
    });
    return outcome(r);
  } catch (err) {
    recordError('push.desk', err);
    return { wired: false, detail: 'The push could not be sent.' };
  }
}
