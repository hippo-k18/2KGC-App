import 'server-only';

import { createHash } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID, SUBCOLLECTIONS, type SubmissionContactMessageDoc } from '@kgc/shared';
import { cfpPlainMessage, sendCfpMessage } from '@kgc/scripts/src/lib/email';
import { appendAudit } from './audit';
import { listCfpSubmissions } from './cfp';
import { db } from './firestore';
import { inCfpScope, matchesKey, splitScopeKey, type CfpScope } from './team-core';

/**
 * "Email all speakers in this track" (T446).
 *
 * One email per accepted speaker, from contact@ through the same path as
 * "Contact the author", so nobody sees anybody else's address. A copy is kept
 * on each submission like a Contact message, which is what the program chair
 * reads.
 *
 * Who gets it is worked out here, on the server, every time: the call's
 * accepted talks (not withdrawn, with an author address) that match the chosen
 * track *and* sit inside the sender's own scope. Nothing about the list comes
 * from the form, so a track owner can never reach past their tracks.
 *
 * ── A double click or a retry sends nothing twice ──────────────────────────
 *
 * Each message gets a key from who sends it, the call, the track, the words
 * and the day. Each speaker's copy is the document `bulk-{key}` on their
 * submission, claimed in a transaction before the send: a second press finds
 * it and skips that speaker. Only a copy whose send was refused or skipped is
 * tried again. The same key goes to Resend as its idempotency key too.
 */

export interface SpeakerRecipient {
  submissionId: string;
  name?: string;
  email: string;
  title: string;
}

export type SpeakerEmailResult = { ok: true; message: string } | { ok: false; error: string };

export const NOT_YOUR_TRACK = 'That track is not one you manage. Nothing was sent.';

/** Accepted speakers of `key` in `callId`, cut to the sender's scope. */
export async function speakerRecipients(
  callId: string,
  scope: CfpScope,
  key: string,
): Promise<{ ok: true; recipients: SpeakerRecipient[] } | { ok: false; error: string }> {
  if (!splitScopeKey(key)) return { ok: false, error: 'Choose a track.' };
  if (scope !== null && !scope.has(key)) return { ok: false, error: NOT_YOUR_TRACK };
  // Strict: a failed read must not look like "nobody to write to".
  const rows = await listCfpSubmissions(callId, { strict: true });
  const recipients = rows
    .filter(
      (r) =>
        r.status === 'accepted' &&
        !r.acceptance?.withdrawnAtMs &&
        matchesKey(r, key) &&
        inCfpScope(scope, r) &&
        Boolean(r.email),
    )
    .map((r) => ({ submissionId: r.id, name: r.name, email: r.email as string, title: r.title }))
    .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
  return { ok: true, recipients };
}

export function cleanSpeakerEmail(subject: string, text: string): { subject: string; text: string } | { error: string } {
  const s = subject.replace(/\s+/g, ' ').trim();
  const t = text.replace(/\r\n?/g, '\n').trim();
  if (!s) return { error: 'Write a subject.' };
  if (!t) return { error: 'Write a message.' };
  if (s.length > 200) return { error: 'The subject is too long. Keep it under 200 characters.' };
  if (t.length > 20_000) return { error: 'The message is too long.' };
  return { subject: s, text: t };
}

/** The same message from the same person to the same track on the same day is one send. */
export function speakerEmailKey(input: {
  actor: string;
  callId: string;
  key: string;
  subject: string;
  text: string;
  nowMs: number;
}): string {
  const day = new Date(input.nowMs).toISOString().slice(0, 10);
  return createHash('sha256')
    .update([input.actor.toLowerCase(), input.callId, input.key, input.subject, input.text, day].join('\u0000'))
    .digest('hex')
    .slice(0, 32);
}

export async function sendSpeakerEmail(input: {
  callId: string;
  key: string;
  subject: string;
  text: string;
  actor: string;
  scope: CfpScope;
  /** The count the sender confirmed. A list that changed since the preview is refused. */
  expected: number;
  nowMs?: number;
}): Promise<SpeakerEmailResult> {
  const words = cleanSpeakerEmail(input.subject, input.text);
  if ('error' in words) return { ok: false, error: words.error };
  const list = await speakerRecipients(input.callId, input.scope, input.key);
  if (!list.ok) return list;
  const recipients = list.recipients;
  if (recipients.length === 0) return { ok: false, error: 'There are no accepted speakers in that track. Nothing was sent.' };
  if (recipients.length !== input.expected) {
    return {
      ok: false,
      error: `The list changed since the preview: it is ${recipients.length} speaker${recipients.length === 1 ? '' : 's'} now. Nothing was sent. Look at the preview again.`,
    };
  }

  const now = input.nowMs ?? Date.now();
  const bulkKey = speakerEmailKey({ ...words, actor: input.actor, callId: input.callId, key: input.key, nowMs: now });
  const message = cfpPlainMessage(words.subject, words.text);
  const at = Timestamp.fromMillis(now);
  let sent = 0;
  let already = 0;
  let skipped = 0;
  let failed = 0;

  for (const r of recipients) {
    const ref = db()
      .collection(COLLECTIONS.submissions)
      .doc(r.submissionId)
      .collection(SUBCOLLECTIONS.contactMessages)
      .doc(`bulk-${bulkKey}`);
    const mine = await db().runTransaction(async (tx) => {
      const held = await tx.get(ref);
      const outcome = held.exists ? (held.get('outcome') as SubmissionContactMessageDoc['outcome']) : null;
      if (outcome === 'sent' || outcome === 'sending') return false;
      tx.set(ref, {
        eventId: EVENT_ID,
        at,
        by: input.actor,
        to: r.email,
        subject: words.subject,
        text: words.text,
        outcome: 'sending',
        broadcast: { key: bulkKey, scope: input.key },
      } satisfies SubmissionContactMessageDoc);
      return true;
    });
    if (!mine) {
      already++;
      continue;
    }
    const outcome = await sendCfpMessage(db(), {
      to: r.email,
      template: 'cfp-contact',
      submissionId: r.submissionId,
      actor: input.actor,
      message,
      idempotencyKey: bulkKey,
    });
    await ref.update({ outcome });
    if (outcome === 'sent') sent++;
    else if (outcome === 'skipped') skipped++;
    else failed++;
  }

  await appendAudit({
    actor: input.actor,
    action: 'call.cfpSpeakersEmail',
    targetPath: `${COLLECTIONS.calls}/${input.callId}`,
    targetId: input.callId,
    before: {},
    after: { track: input.key, subject: words.subject, recipients: recipients.length, sent, already, skipped, failed },
  });

  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  const parts: string[] = [];
  if (sent) parts.push(`Sent to ${n(sent, 'speaker', 'speakers')}, one email each. Replies arrive in the contact@ inbox.`);
  if (already) parts.push(`${n(already, 'speaker already had', 'speakers already had')} this message and ${already === 1 ? 'was' : 'were'} not emailed again.`);
  if (skipped) parts.push(`Email is not switched on, so ${n(skipped, 'speaker was', 'speakers were')} not emailed.`);
  if (failed) parts.push(`${n(failed, 'email was', 'emails were')} refused. Press Send again to retry only ${failed === 1 ? 'that one' : 'those'}.`);
  return sent > 0 || (already > 0 && !skipped && !failed) ? { ok: true, message: parts.join(' ') } : { ok: false, error: parts.join(' ') };
}
