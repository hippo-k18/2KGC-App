import 'server-only';

import type { Firestore } from 'firebase-admin/firestore';
import {
  ANNOUNCEMENTS_HREF,
  COLLECTIONS,
  EVENT_ID,
  SUBCOLLECTIONS,
  announcementNoticeId,
  queueAction,
  type AnnouncementAudience,
  type AnnouncementEmailMode,
  type AnnouncementQueueDoc,
  type NotificationDoc,
  type RegistrationDoc,
  type UserDoc,
} from '@kgc/shared';
import { emailEnabled, sendBulkMessage } from '@kgc/scripts/src/lib/email';
import { mergeAttendees, type AttendeeRow } from './attendees-core';
import {
  announcementCampaignId,
  audienceMembers,
  audienceRecipients,
  type AudienceRecipients,
} from './announcement-core';
import { announcementPush, type PushOutcome } from './push';
import { startBulkSend } from './send-jobs';

/**
 * Targeted, scheduled and emailed announcements (T569).
 *
 * ── Where an announcement lives ─────────────────────────────────────────────
 *
 * `announcementQueue/{id}` is the organizer's record: a draft, a scheduled
 * send, or what was sent and to whom. It is server-only, so no phone can read
 * a draft or work out who a targeted announcement was for. Sending writes what
 * attendees read:
 *
 * - **Everyone**: `announcements/{id}`, the same document the app has always
 *   listened to, under the same id. Nothing changes for any app build.
 * - **A smaller audience**: `users/{uid}/notifications/ann_{id}` for each app
 *   account in it. That subcollection is owner-read and server-written in
 *   `firestore.rules` already, so targeting needs no rules change, and an
 *   attendee outside the audience cannot read it. Build 12 shows these in the
 *   announcements list; older builds show them as an unread notice on Home.
 *
 * ── Delivery is three steps, each recorded ──────────────────────────────────
 *
 * In the app, then push, then email. Each step sets `delivered.<step>` when it
 * finishes, so a send that is interrupted (a restart, a failed write) is
 * retried by the timer without repeating a finished step. The notice ids and
 * the announcement id are fixed, so even a repeated in-app step overwrites
 * rather than duplicates, and the email campaign id is fixed per announcement,
 * so `emailLog` keeps anybody from being mailed twice.
 *
 * ── Who sends ───────────────────────────────────────────────────────────────
 *
 * "Send now" sends from the server action. A scheduled announcement is sent by
 * the droplet's `kgc-announce-cron.timer` through `/api/cron/announcements`.
 * Both take the announcement with a transaction first (`claim`), so the button
 * and the timer cannot both send it.
 *
 * Takes the store as a parameter so the emulator suite runs the real thing.
 * Dates are native `Date`s, never sentinels (AGENTS.md gotcha 8).
 */

export type PushFn = (args: {
  announcementId: string;
  title: string;
  body?: string;
  uids?: readonly string[];
}) => Promise<PushOutcome>;

export interface DeliveryDeps {
  push?: PushFn;
  /** Errors from the background email run, which has no request to report to. */
  onError?: (err: unknown) => void;
}

const queue = (store: Firestore) => store.collection(COLLECTIONS.announcementQueue);

function millis(t: unknown): number | null {
  const v = t as { toMillis?: () => number } | null | undefined;
  return typeof v?.toMillis === 'function' ? v.toMillis() : null;
}

/** Every attendee row, as Attendees and Segments list them, plus who is in the directory. */
export async function loadAudienceRows(
  store: Firestore,
): Promise<{ rows: AttendeeRow[]; listed: Set<string> }> {
  const [users, regs, dir] = await Promise.all([
    store.collection(COLLECTIONS.users).where('eventId', '==', EVENT_ID).get(),
    store.collection(COLLECTIONS.registrations).where('eventId', '==', EVENT_ID).get(),
    store.collection(COLLECTIONS.directory).where('eventId', '==', EVENT_ID).select().get(),
  ]);
  const rows = mergeAttendees(
    users.docs.map((d) => ({ id: d.id, data: d.data() as UserDoc })),
    regs.docs.map((d) => ({ id: d.id, data: d.data() as RegistrationDoc })),
  );
  return { rows, listed: new Set(dir.docs.map((d) => d.id)) };
}

/** Who an audience reaches right now, for the form's count and for the send. */
export async function resolveRecipients(
  store: Firestore,
  audience: AnnouncementAudience,
  email: AnnouncementEmailMode,
): Promise<AudienceRecipients & { members: number }> {
  const { rows, listed } = await loadAudienceRows(store);
  const members = audienceMembers(audience, rows, listed);
  return { ...audienceRecipients(members, email), members: members.length };
}

export interface AnnouncementInput {
  title: string;
  body: string;
  audience: AnnouncementAudience;
  audienceLabel: string;
  push: boolean;
  email: AnnouncementEmailMode;
}

/**
 * Write a draft, or update one. Only a draft or a failed send may be edited:
 * a scheduled one must be moved back to drafts first, so the version that goes
 * out is never one somebody is half-way through changing.
 */
export async function saveDraft(
  store: Firestore,
  input: AnnouncementInput & { id?: string; actor: string },
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const ref = input.id ? queue(store).doc(input.id) : queue(store).doc();
  const now = new Date();
  return store.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists) {
      const status = snap.get('status') as AnnouncementQueueDoc['status'];
      if (status !== 'draft' && status !== 'failed') {
        return {
          ok: false as const,
          error:
            status === 'scheduled'
              ? 'This announcement is scheduled. Move it back to drafts before editing it.'
              : 'This announcement has already gone out and cannot be edited.',
        };
      }
    } else if (input.id) {
      return { ok: false as const, error: 'That draft no longer exists.' };
    }
    tx.set(
      ref,
      {
        eventId: EVENT_ID,
        title: input.title,
        body: input.body,
        audience: input.audience,
        audienceLabel: input.audienceLabel,
        push: input.push,
        email: input.email,
        status: 'draft',
        updatedAt: now,
        updatedBy: input.actor,
        ...(snap.exists ? {} : { createdAt: now, createdBy: input.actor }),
      },
      { merge: true },
    );
    return { ok: true as const, id: ref.id };
  });
}

/** Draft → scheduled, for `sendAt`. */
export async function scheduleDraft(
  store: Firestore,
  id: string,
  sendAt: Date,
  actor: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const ref = queue(store).doc(id);
  return store.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: false as const, error: 'That draft no longer exists.' };
    const status = snap.get('status');
    if (status !== 'draft' && status !== 'failed') {
      return { ok: false as const, error: 'Only a draft can be scheduled.' };
    }
    tx.update(ref, { status: 'scheduled', sendAt, sentBy: actor, updatedAt: new Date(), updatedBy: actor });
    return { ok: true as const };
  });
}

/** Scheduled → draft. Refused once the timer has taken it. */
export async function unschedule(
  store: Firestore,
  id: string,
  actor: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const ref = queue(store).doc(id);
  return store.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: false as const, error: 'That announcement no longer exists.' };
    if (snap.get('status') !== 'scheduled') {
      return { ok: false as const, error: 'It is no longer scheduled; it may already be going out.' };
    }
    tx.update(ref, { status: 'draft', sendAt: null, updatedAt: new Date(), updatedBy: actor });
    return { ok: true as const };
  });
}

/** Delete a draft or a failed send. Anything sent stays as the record. */
export async function deleteDraft(store: Firestore, id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const ref = queue(store).doc(id);
  return store.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: true as const };
    const status = snap.get('status');
    if (status !== 'draft' && status !== 'failed') {
      return { ok: false as const, error: 'Only a draft can be deleted. Move a scheduled one back to drafts first.' };
    }
    tx.delete(ref);
    return { ok: true as const };
  });
}

/**
 * Take an announcement for sending. `from` names the statuses the caller may
 * take it from; a `sending` one is taken only when its claim has gone stale.
 */
async function claim(
  store: Firestore,
  id: string,
  from: readonly AnnouncementQueueDoc['status'][],
  actor: string | undefined,
  nowMs: number,
): Promise<boolean> {
  const ref = queue(store).doc(id);
  return store.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;
    const doc = snap.data() as AnnouncementQueueDoc;
    if (!from.includes(doc.status)) return false;
    if (doc.status === 'sending') {
      const action = queueAction(
        { status: doc.status, claimedAtMs: millis(doc.claimedAt), attempts: doc.attempts },
        nowMs,
      );
      if (action !== 'retry') return false;
    }
    tx.update(ref, {
      status: 'sending',
      claimedAt: new Date(nowMs),
      attempts: (doc.attempts ?? 0) + 1,
      ...(actor ? { sentBy: actor } : {}),
      error: null,
    });
    return true;
  });
}

/** Firestore batches hold 500 writes; stay under it. */
const BATCH = 400;

/** The three steps, for an announcement this caller has claimed. */
async function deliver(store: Firestore, id: string, deps: DeliveryDeps): Promise<AnnouncementQueueDoc> {
  const ref = queue(store).doc(id);
  const doc = (await ref.get()).data() as AnnouncementQueueDoc;
  const done = { ...(doc.delivered ?? {}) };
  const everyone = doc.audience.kind === 'everyone';
  const recipients = await resolveRecipients(store, doc.audience, doc.email);
  const sentAt = millis(doc.sentAt) !== null ? (doc.sentAt as unknown as Date) : new Date();
  const update: Record<string, unknown> = {};

  // 1. In the app.
  if (!done.inApp) {
    if (everyone) {
      await store.collection(COLLECTIONS.announcements).doc(id).set({
        eventId: EVENT_ID,
        title: doc.title,
        body: doc.body,
        authorId: doc.sentBy ?? doc.updatedBy,
        push: doc.push,
        createdAt: sentAt,
        updatedAt: sentAt,
      });
    } else {
      const notice: NotificationDoc = {
        type: 'announcement',
        title: doc.title,
        body: doc.body,
        href: ANNOUNCEMENTS_HREF,
        read: false,
        createdAt: sentAt as unknown as NotificationDoc['createdAt'],
      };
      for (let i = 0; i < recipients.appUids.length; i += BATCH) {
        const batch = store.batch();
        for (const uid of recipients.appUids.slice(i, i + BATCH)) {
          batch.set(
            store
              .collection(COLLECTIONS.users)
              .doc(uid)
              .collection(SUBCOLLECTIONS.notifications)
              .doc(announcementNoticeId(id)),
            notice,
          );
        }
        await batch.commit();
      }
    }
    done.inApp = true;
    await ref.update({
      'delivered.inApp': true,
      sentAt,
      'recipients.app': recipients.appUids.length,
    });
  }

  // 2. Push. Recorded as done whether or not a device took it: a push that
  // cannot be sent now (no key, no sender for a chosen group) is reported on
  // the dashboard, not retried for ever.
  if (doc.push && !done.push) {
    const push = deps.push ?? announcementPush;
    const outcome = await push({
      announcementId: id,
      title: doc.title,
      body: doc.body,
      ...(everyone ? {} : { uids: recipients.appUids }),
    });
    done.push = true;
    update['delivered.push'] = true;
    update.pushNote = outcome.detail;
  }

  // 3. Email, in the background with the bulk sender's lock and progress.
  if (doc.email !== 'none' && !done.email) {
    if (recipients.emails.length === 0) {
      update.emailNote = 'Nobody in this audience needed an email.';
    } else if (!emailEnabled() && !process.env.EMAIL_CAPTURE_DIR) {
      update.emailNote = 'Not emailed: no email provider is configured on this deployment.';
    } else {
      const campaignId = announcementCampaignId(id);
      const actor = doc.sentBy ?? doc.updatedBy;
      const started = await startBulkSend({
        store,
        campaignId,
        kind: 'announcement',
        audience: 'announcement',
        label: doc.audienceLabel,
        subject: doc.title,
        actor,
        recipients: recipients.emails,
        send: (r, ctx) =>
          sendBulkMessage(store, {
            to: r.email,
            name: r.name,
            subject: doc.title,
            body: doc.body,
            campaignId: ctx.campaignId,
            issuedAt: ctx.issuedAt,
            actor,
          }),
        onError: deps.onError,
      });
      update.emailCampaignId = campaignId;
      if (started.started) {
        lastEmailRun = started.done;
      } else if (started.reason === 'busy') {
        update.emailNote = 'The email for this announcement is already going out.';
      }
    }
    update['delivered.email'] = true;
    update['recipients.email'] = recipients.emails.length;
  }

  update.status = 'sent';
  update.error = null;
  await ref.update(update);
  return (await ref.get()).data() as AnnouncementQueueDoc;
}

/**
 * The background email run started by the last delivery in this process.
 * Tests await it; nothing else needs to.
 */
let lastEmailRun: Promise<void> | null = null;
export function lastAnnouncementEmailRun(): Promise<void> | null {
  return lastEmailRun;
}

async function deliverOrRecord(store: Firestore, id: string, deps: DeliveryDeps): Promise<
  { ok: true; doc: AnnouncementQueueDoc } | { ok: false; error: string }
> {
  try {
    return { ok: true, doc: await deliver(store, id, deps) };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'The send failed.';
    // Left `sending`: the timer retries it once the claim goes stale.
    await queue(store).doc(id).update({ error }).catch(() => undefined);
    deps.onError?.(err);
    return { ok: false, error };
  }
}

/** Send a draft now (the button). */
export async function sendNow(
  store: Firestore,
  id: string,
  actor: string,
  deps: DeliveryDeps = {},
): Promise<{ ok: true; doc: AnnouncementQueueDoc } | { ok: false; error: string }> {
  if (!(await claim(store, id, ['draft', 'failed'], actor, Date.now()))) {
    return { ok: false, error: 'It is already going out, or it has been sent.' };
  }
  return deliverOrRecord(store, id, deps);
}

export interface DueRunResult {
  sent: number;
  retried: number;
  failed: number;
  errors: number;
}

/**
 * The timer: send what is due, retry what a restart interrupted, and give up
 * on what keeps failing. One query, on `status` alone (single-field index).
 */
export async function runDueAnnouncements(
  store: Firestore,
  opts: { now?: number } & DeliveryDeps = {},
): Promise<DueRunResult> {
  const now = opts.now ?? Date.now();
  const snap = await queue(store).where('status', 'in', ['scheduled', 'sending']).get();
  const out: DueRunResult = { sent: 0, retried: 0, failed: 0, errors: 0 };

  const due = snap.docs
    .map((d) => ({ id: d.id, doc: d.data() as AnnouncementQueueDoc }))
    .filter((r) => r.doc.eventId === EVENT_ID)
    .sort((a, b) => (millis(a.doc.sendAt) ?? 0) - (millis(b.doc.sendAt) ?? 0));

  for (const { id, doc } of due) {
    const action = queueAction(
      {
        status: doc.status,
        sendAtMs: millis(doc.sendAt),
        claimedAtMs: millis(doc.claimedAt),
        attempts: doc.attempts,
      },
      now,
    );
    if (!action) continue;
    if (action === 'fail') {
      await queue(store)
        .doc(id)
        .update({
          status: 'failed',
          error: doc.error ?? 'The send was interrupted three times. Check it and send it again.',
        });
      out.failed++;
      continue;
    }
    if (!(await claim(store, id, [doc.status], undefined, now))) continue;
    const r = await deliverOrRecord(store, id, opts);
    if (!r.ok) out.errors++;
    else if (action === 'retry') out.retried++;
    else out.sent++;
  }
  return out;
}

export interface QueueRow {
  id: string;
  doc: AnnouncementQueueDoc;
  sendAtMs: number | null;
  sentAtMs: number | null;
  updatedAtMs: number | null;
}

/** Every queue entry for this event, newest first. */
export async function listQueue(store: Firestore): Promise<QueueRow[]> {
  const snap = await queue(store).where('eventId', '==', EVENT_ID).get();
  return snap.docs
    .map((d) => {
      const doc = d.data() as AnnouncementQueueDoc;
      return {
        id: d.id,
        doc,
        sendAtMs: millis(doc.sendAt),
        sentAtMs: millis(doc.sentAt),
        updatedAtMs: millis(doc.updatedAt),
      };
    })
    .sort((a, b) => (b.sentAtMs ?? b.updatedAtMs ?? 0) - (a.sentAtMs ?? a.updatedAtMs ?? 0));
}

/**
 * When anything last went out to attendees, for the send-now cooldown:
 * the newest announcement on the wall or the newest targeted send.
 */
export async function lastSentAtMs(store: Firestore): Promise<number | null> {
  const [wall, sent] = await Promise.all([
    store
      .collection(COLLECTIONS.announcements)
      .where('eventId', '==', EVENT_ID)
      .orderBy('createdAt', 'desc')
      .limit(1)
      .get(),
    queue(store).where('status', '==', 'sent').get(),
  ]);
  const times = [
    millis(wall.docs[0]?.get('createdAt')),
    ...sent.docs.filter((d) => d.get('eventId') === EVENT_ID).map((d) => millis(d.get('sentAt'))),
  ].filter((t): t is number => t !== null);
  return times.length ? Math.max(...times) : null;
}
