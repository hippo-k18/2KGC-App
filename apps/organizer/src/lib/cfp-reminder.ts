import 'server-only';

import { Timestamp } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID, SUBCOLLECTIONS, type SubmissionContactMessageDoc } from '@kgc/shared';
import { cfpDraftReminderMessage, sendCfpMessage } from '@kgc/scripts/src/lib/email';
import { appendAudit } from './audit';
import { getCall, windowOf, type CallRow } from './calls';
import {
  LINK_PLACEHOLDER,
  closesOnLabel,
  currentReminder,
  draftReminderIdempotencyKey,
  reminderDates,
  type ReminderDate,
} from './cfp-reminder-core';
import { db } from './firestore';
import {
  inLane,
  paceBroadcastMail,
  sameDigest,
  signParts,
  takeBroadcastPlace,
  type BroadcastKind,
} from './speaker-email';
import { listSubmissions, submissionLink, submissionLinksAvailable } from './submissions';

/**
 * "Nudge incomplete submitters" (T599): the reminder to finish a draft, sent
 * from the call's dashboard screen on one of its reminder dates.
 *
 * It follows the track email's safe bulk pattern (T448, `speaker-email.ts`)
 * and uses its helpers:
 *
 * - **Exactly the previewed list.** The preview signs the sender, the call, the
 *   reminder date, and every recipient's id, address and email as it would be
 *   sent. The send works all of it out again and refuses unless it signs to the
 *   same value, so a draft submitted or started since, or a changed title or
 *   close date, is refused rather than sent. No digest, no send.
 * - **Once per person per reminder.** Each copy is `reminder-{date}` in the
 *   submission's `contactMessages`, claimed in a transaction before the send. A
 *   second press skips everyone who has it; only a refused or skipped copy is
 *   tried again. The stored text has a placeholder where the link went, so no
 *   working link is kept.
 * - **Rate and pace.** 3 sends in 10 minutes and 10 a day per sender, in its own
 *   `rateLimits/cfpReminder_…` counter. It runs in the same broadcast lane and
 *   at the same pace as the track email, so receipts are never stuck behind it.
 *
 * Only the reminder due now can be sent: the latest date that has arrived,
 * while the call is open (`cfp-reminder-core.ts`).
 */

export const REMINDER_KIND: BroadcastKind = { kind: 'cfpReminder', did: 'sent a reminder' };

export const REMINDER_CHANGED =
  'The list of drafts or the email changed since the preview. Nothing was sent. Press Preview again and check who it goes to.';

export interface ReminderRecipient {
  submissionId: string;
  name?: string;
  email: string;
  title: string;
  /** The email with a placeholder for the link: what the preview shows and the copy keeps. */
  subject: string;
  text: string;
}

type Context =
  | { ok: true; call: CallRow; reminder: ReminderDate; recipients: ReminderRecipient[] }
  | { ok: false; error: string };

/** Everything the preview and the send both work out, from the database, every time. */
async function reminderContext(callId: string, date: string, nowMs: number): Promise<Context> {
  const call = await getCall(callId);
  if (!call) return { ok: false, error: 'That call no longer exists. Nothing was sent.' };
  if (windowOf(call, new Date(nowMs)).state !== 'open') {
    return { ok: false, error: 'The call is not open, so drafts cannot be finished. Nothing was sent.' };
  }
  const reminder = currentReminder(reminderDates(call, nowMs));
  if (!reminder || reminder.date !== date) {
    return { ok: false, error: 'That is not the reminder due now. Reload the page. Nothing was sent.' };
  }
  if (!submissionLinksAvailable()) {
    return { ok: false, error: 'Links to drafts cannot be made on this server, so the reminder cannot be sent.' };
  }
  // Strict: a failed read must not look like "no drafts".
  const rows = await listSubmissions(callId, { strict: true });
  const closesOn = closesOnLabel(call.closesAtLocal);
  const recipients = rows
    .filter((r) => r.status === 'draft' && Boolean(r.author?.email))
    .map((r) => {
      const m = cfpDraftReminderMessage({
        name: r.author?.name,
        callTitle: call.title,
        title: r.title,
        closesOn,
        link: LINK_PLACEHOLDER,
      });
      return {
        submissionId: r.id,
        name: r.author?.name || undefined,
        email: (r.author?.email ?? '').trim().toLowerCase(),
        title: r.title,
        subject: m.subject,
        text: m.text,
      };
    })
    .sort((a, b) => a.submissionId.localeCompare(b.submissionId));
  return { ok: true, call, reminder, recipients };
}

/** What the preview signs and the send checks. */
export function reminderDigest(input: {
  actor: string;
  callId: string;
  date: string;
  recipients: readonly Pick<ReminderRecipient, 'submissionId' | 'email' | 'subject' | 'text'>[];
}): string {
  return signParts([
    'cfp-reminder-v1',
    input.actor.toLowerCase(),
    input.callId,
    input.date,
    ...[...input.recipients]
      .sort((a, b) => a.submissionId.localeCompare(b.submissionId))
      .map((r) => [r.submissionId, r.email, r.subject, r.text].join('\u0001')),
  ]);
}

const copyRef = (submissionId: string, date: string) =>
  db()
    .collection(COLLECTIONS.submissions)
    .doc(submissionId)
    .collection(SUBCOLLECTIONS.contactMessages)
    .doc(`reminder-${date}`);

const done = (o: SubmissionContactMessageDoc['outcome'] | null) => o === 'sent' || o === 'sending';

/** Which of these already have this reminder (sent, or being sent). */
async function alreadyReminded(recipients: readonly ReminderRecipient[], date: string): Promise<Set<string>> {
  if (recipients.length === 0) return new Set();
  const snaps = await db().getAll(...recipients.map((r) => copyRef(r.submissionId, date)));
  const out = new Set<string>();
  snaps.forEach((s, i) => {
    if (s.exists && done(s.get('outcome') as SubmissionContactMessageDoc['outcome'])) out.add(recipients[i].submissionId);
  });
  return out;
}

export interface ReminderPreview {
  ok: true;
  date: string;
  label: string;
  /** Everyone with a draft, including those who already had this reminder. */
  recipients: { submissionId: string; name?: string; email: string; already: boolean }[];
  /** The email as the first recipient gets it, with a placeholder for their link. */
  sample: { subject: string; text: string };
  digest: string;
}

export async function previewDraftReminder(input: {
  callId: string;
  date: string;
  actor: string;
  nowMs?: number;
}): Promise<ReminderPreview | { ok: false; error: string }> {
  const ctx = await reminderContext(input.callId, input.date, input.nowMs ?? Date.now());
  if (!ctx.ok) return ctx;
  if (ctx.recipients.length === 0) return { ok: false, error: 'There are no drafts with an address to remind.' };
  const already = await alreadyReminded(ctx.recipients, input.date);
  const first = ctx.recipients.find((r) => !already.has(r.submissionId)) ?? ctx.recipients[0];
  return {
    ok: true,
    date: ctx.reminder.date,
    label: ctx.reminder.label,
    recipients: ctx.recipients.map((r) => ({
      submissionId: r.submissionId,
      name: r.name,
      email: r.email,
      already: already.has(r.submissionId),
    })),
    sample: { subject: first.subject, text: first.text },
    digest: reminderDigest({ actor: input.actor, callId: input.callId, date: input.date, recipients: ctx.recipients }),
  };
}

export async function sendDraftReminder(input: {
  callId: string;
  date: string;
  actor: string;
  /** What the preview returned. Without it, or when anything differs, nothing is sent. */
  digest: string;
  nowMs?: number;
}): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const now = input.nowMs ?? Date.now();
  const ctx = await reminderContext(input.callId, input.date, now);
  if (!ctx.ok) return ctx;
  if (!input.digest) return { ok: false, error: REMINDER_CHANGED };
  const expected = reminderDigest({ actor: input.actor, callId: input.callId, date: input.date, recipients: ctx.recipients });
  if (!sameDigest(expected, input.digest)) return { ok: false, error: REMINDER_CHANGED };
  const recipients = ctx.recipients;
  if (recipients.length === 0) return { ok: false, error: 'There are no drafts with an address to remind. Nothing was sent.' };
  const { call, reminder } = ctx;

  return inLane(async () => {
    // A press that finds everybody already reminded is not a new send and does not count.
    const already0 = await alreadyReminded(recipients, input.date);
    if (already0.size === recipients.length) {
      return {
        ok: true as const,
        message: `Every one of the ${recipients.length} draft${recipients.length === 1 ? '' : 's'} already had this reminder, so nothing was sent again.`,
      };
    }
    const place = await takeBroadcastPlace(input.actor, now, REMINDER_KIND);
    if (!place.ok) return place;

    const closesOn = closesOnLabel(call.closesAtLocal);
    const at = Timestamp.fromMillis(now);
    let sent = 0;
    let already = 0;
    let skipped = 0;
    let failed = 0;

    for (const r of recipients) {
      const ref = copyRef(r.submissionId, input.date);
      const mine = await db().runTransaction(async (tx) => {
        const doc = await tx.get(ref);
        if (doc.exists && done(doc.get('outcome') as SubmissionContactMessageDoc['outcome'])) return false;
        tx.set(ref, {
          eventId: EVENT_ID,
          at,
          by: input.actor,
          to: r.email,
          subject: r.subject,
          text: r.text,
          outcome: 'sending',
          reminder: { date: reminder.date, daysBefore: reminder.daysBefore },
        } satisfies SubmissionContactMessageDoc);
        return true;
      });
      if (!mine) {
        already++;
        continue;
      }
      await paceBroadcastMail();
      const outcome = await sendCfpMessage(db(), {
        to: r.email,
        template: 'cfp-draft-reminder',
        submissionId: r.submissionId,
        actor: input.actor,
        message: cfpDraftReminderMessage({
          name: r.name,
          callTitle: call.title,
          title: r.title,
          closesOn,
          link: submissionLink(r.submissionId),
        }),
        idempotencyKey: draftReminderIdempotencyKey(input.callId, input.date, r.submissionId),
      });
      await ref.update({ outcome });
      if (outcome === 'sent') sent++;
      else if (outcome === 'skipped') skipped++;
      else failed++;
    }

    await appendAudit({
      actor: input.actor,
      action: 'call.cfpDraftReminder',
      targetPath: `${COLLECTIONS.calls}/${input.callId}`,
      targetId: input.callId,
      before: {},
      after: {
        reminderDate: reminder.date,
        daysBefore: reminder.daysBefore,
        recipients: recipients.length,
        sent,
        already,
        skipped,
        failed,
      },
    });

    const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
    const parts: string[] = [];
    if (sent) parts.push(`Reminder sent to ${n(sent, 'person', 'people')} with a draft, one email each.`);
    if (already) parts.push(`${n(already, 'person already had', 'people already had')} this reminder and ${already === 1 ? 'was' : 'were'} not emailed again.`);
    if (skipped) parts.push(`Email is not switched on, so ${n(skipped, 'person was', 'people were')} not emailed.`);
    if (failed) parts.push(`${n(failed, 'email was', 'emails were')} refused. Press Send again to retry only ${failed === 1 ? 'that one' : 'those'}.`);
    return sent > 0 || (already > 0 && !skipped && !failed)
      ? { ok: true as const, message: parts.join(' ') }
      : { ok: false as const, error: parts.join(' ') };
  });
}
