import 'server-only';

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID, SUBCOLLECTIONS, TIME_ZONE, type SubmissionContactMessageDoc } from '@kgc/shared';
import { cfpPlainMessage, sendCfpMessage } from '@kgc/scripts/src/lib/email';
import { appendAudit } from './audit';
import { listCfpSubmissions } from './cfp';
import { db } from './firestore';
import { inCfpScope, matchesKey, splitScopeKey, type CfpScope } from './team-core';

/**
 * "Email all speakers in this track" (T446, T448).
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
 * ── The send is exactly what was previewed (T448) ──────────────────────────
 *
 * The preview signs the sorted recipient ids, the track, the subject and the
 * body with the dashboard's secret, for this sender. The confirm form posts
 * that digest back, and the send works the list out again and refuses unless
 * it signs to the same value. So a speaker who joined the track after the
 * preview, or a message edited in the request, is refused rather than sent,
 * and a send that never had a preview has no digest to show.
 *
 * ── A double click or a retry sends nothing twice ──────────────────────────
 *
 * Each speaker's copy is the document `bulk-{key}` on their submission, where
 * the key is a hash of the subject and the body and nothing else: the same
 * words to the same speaker are one email, on any day and from any sender. It
 * is claimed in a transaction before the send, so a second press skips it.
 * Only a copy whose send was refused or skipped is tried again. The key goes
 * to Resend as its idempotency key too.
 *
 * ── Rate and pacing (T448) ──────────────────────────────────────────────────
 *
 * Each sender may start at most 3 of these in 10 minutes and 10 in 24 hours,
 * counted in `rateLimits` so a restart does not reset it. A press that finds
 * every speaker already emailed does not count.
 *
 * Receipts must not wait behind a broadcast. Every mail from this process
 * already shares one Resend slot queue (2 a second, first come first served),
 * and the website sends receipts from its own process against the same team
 * limit. So broadcasts here run one at a time, and each paces itself to one
 * mail a second (`BROADCAST_MAX_PER_SECOND`): at most half the limit, which
 * leaves the other half free for receipts and every other transactional send.
 */

export interface SpeakerRecipient {
  submissionId: string;
  name?: string;
  email: string;
  title: string;
}

export type SpeakerEmailResult = { ok: true; message: string } | { ok: false; error: string };

export const NOT_YOUR_TRACK = 'That track is not one you manage. Nothing was sent.';
export const LIST_CHANGED =
  'The list of speakers or the message changed since the preview. Nothing was sent. Press Preview again and check who it goes to.';

export const RATE = { shortMs: 10 * 60_000, shortMax: 3, dayMs: 24 * 60 * 60_000, dayMax: 10 } as const;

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

/** The same words are the same message: one email per speaker, ever, until the words change. */
export function speakerEmailKey(input: { subject: string; text: string }): string {
  return createHash('sha256').update(`${input.subject}\u0000${input.text}`).digest('hex').slice(0, 32);
}

function digestSecret(): string {
  const s = process.env.CONSOLE_SESSION_SECRET;
  if (!s || s.length < 16) throw new Error('CONSOLE_SESSION_SECRET is missing or too short.');
  return s;
}

/**
 * HMAC over `parts` with the dashboard's secret. Shared by every bulk send that
 * previews first (T448, T599), each with its own first part so a digest from
 * one can never be posted to another.
 */
export function signParts(parts: readonly string[]): string {
  return createHmac('sha256', digestSecret()).update(parts.join('\u0000')).digest('hex');
}

/** What the preview signs and the send checks: this sender, this list, these words. */
export function previewDigest(input: {
  actor: string;
  callId: string;
  key: string;
  submissionIds: readonly string[];
  subject: string;
  text: string;
}): string {
  return signParts([
    'speaker-email-v1',
    input.actor.toLowerCase(),
    input.callId,
    input.key,
    [...input.submissionIds].sort().join(','),
    input.subject,
    input.text,
  ]);
}

export function sameDigest(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}

/** The preview: who it goes to, and the digest the confirm step posts back. */
export async function previewSpeakerEmail(input: {
  callId: string;
  key: string;
  subject: string;
  text: string;
  actor: string;
  scope: CfpScope;
}): Promise<
  | { ok: true; recipients: SpeakerRecipient[]; subject: string; text: string; digest: string }
  | { ok: false; error: string }
> {
  const words = cleanSpeakerEmail(input.subject, input.text);
  if ('error' in words) return { ok: false, error: words.error };
  const list = await speakerRecipients(input.callId, input.scope, input.key);
  if (!list.ok) return list;
  if (list.recipients.length === 0) return { ok: false, error: 'There are no accepted speakers in that track yet.' };
  const digest = previewDigest({
    actor: input.actor,
    callId: input.callId,
    key: input.key,
    submissionIds: list.recipients.map((r) => r.submissionId),
    ...words,
  });
  return { ok: true, recipients: list.recipients, ...words, digest };
}

// ---------------------------------------------------------------------------
// The limit: 3 in 10 minutes, 10 in 24 hours, per sender
// ---------------------------------------------------------------------------

/** Which bulk send a limit counts. Each has its own counter per sender. */
export interface BroadcastKind {
  /** The `rateLimits` id prefix and the document's `kind`. */
  kind: string;
  /** Finishes "You have already …": "emailed a track", "sent a reminder". */
  did: string;
}

export const SPEAKER_EMAIL_KIND: BroadcastKind = { kind: 'speakerEmail', did: 'emailed a track' };

const limitRef = (actor: string, kind: string) =>
  db()
    .collection(COLLECTIONS.rateLimits)
    .doc(`${kind}_${createHash('sha256').update(actor.toLowerCase()).digest('hex').slice(0, 40)}`);

const etTime = (ms: number) =>
  new Date(ms).toLocaleTimeString('en-US', { timeZone: TIME_ZONE, hour: 'numeric', minute: '2-digit' });

/** Pure: whether one more is allowed now, given the earlier starts. */
export function broadcastAllowed(
  startsMs: readonly number[],
  now: number,
  did: string = SPEAKER_EMAIL_KIND.did,
): { ok: true } | { ok: false; error: string } {
  const recent = startsMs.filter((t) => now - t < RATE.shortMs).sort((a, b) => a - b);
  const today = startsMs.filter((t) => now - t < RATE.dayMs).sort((a, b) => a - b);
  if (recent.length >= RATE.shortMax) {
    return {
      ok: false,
      error: `You have already ${did} ${RATE.shortMax} times in the last 10 minutes. Nothing was sent. You can send again at ${etTime(recent[recent.length - RATE.shortMax] + RATE.shortMs)} Eastern.`,
    };
  }
  if (today.length >= RATE.dayMax) {
    return {
      ok: false,
      error: `You have already ${did} ${RATE.dayMax} times in the last 24 hours, which is the limit. Nothing was sent. You can send again at ${etTime(today[today.length - RATE.dayMax] + RATE.dayMs)} Eastern.`,
    };
  }
  return { ok: true };
}

/** Takes one place in the sender's limit, or refuses. One transaction, so two tabs cannot both slip under. */
export async function takeBroadcastPlace(
  actor: string,
  now: number,
  kind: BroadcastKind = SPEAKER_EMAIL_KIND,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const ref = limitRef(actor, kind.kind);
  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const starts = ((snap.get('startsMs') as number[] | undefined) ?? []).filter((t) => now - t < RATE.dayMs);
    const allowed = broadcastAllowed(starts, now, kind.did);
    if (!allowed.ok) return allowed;
    tx.set(ref, {
      kind: kind.kind,
      startsMs: [...starts, now],
      updatedAt: new Date(now),
      // For the collection's TTL sweep: a day after the last start nothing here counts.
      expiresAt: new Date(now + RATE.dayMs),
    });
    return { ok: true as const };
  });
}

// ---------------------------------------------------------------------------
// Pacing
// ---------------------------------------------------------------------------

/** Mails a second one broadcast may send. `BROADCAST_MAX_PER_SECOND` overrides 1. */
function broadcastGapMs(): number {
  const n = Number(process.env.BROADCAST_MAX_PER_SECOND);
  return 1_000 / (Number.isFinite(n) && n > 0 ? n : 1);
}

/** When the last broadcast mail from this process went, so the pace holds across broadcasts. */
let lastBroadcastMailAt = 0;

/** One broadcast at a time in this process; the next waits for the one before. */
let lane: Promise<unknown> = Promise.resolve();
export function inLane<T>(run: () => Promise<T>): Promise<T> {
  const next = lane.then(run, run);
  lane = next.catch(() => undefined);
  return next;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Waits for this mail's turn at the broadcast pace, shared by every bulk send in this process. */
export async function paceBroadcastMail(): Promise<void> {
  const wait = lastBroadcastMailAt + broadcastGapMs() - Date.now();
  if (wait > 0) await sleep(wait);
  lastBroadcastMailAt = Date.now();
}

// ---------------------------------------------------------------------------
// The send
// ---------------------------------------------------------------------------

export async function sendSpeakerEmail(input: {
  callId: string;
  key: string;
  subject: string;
  text: string;
  actor: string;
  scope: CfpScope;
  /** What the preview returned. Without it, or when the list or the words differ, nothing is sent. */
  digest: string;
  nowMs?: number;
}): Promise<SpeakerEmailResult> {
  const words = cleanSpeakerEmail(input.subject, input.text);
  if ('error' in words) return { ok: false, error: words.error };
  // Scope first, so a track that is not theirs says so whatever else was posted.
  const list = await speakerRecipients(input.callId, input.scope, input.key);
  if (!list.ok) return list;
  if (!input.digest) return { ok: false, error: LIST_CHANGED };
  const recipients = list.recipients;
  if (recipients.length === 0) return { ok: false, error: 'There are no accepted speakers in that track. Nothing was sent.' };
  const expected = previewDigest({
    actor: input.actor,
    callId: input.callId,
    key: input.key,
    submissionIds: recipients.map((r) => r.submissionId),
    ...words,
  });
  if (!sameDigest(expected, input.digest)) return { ok: false, error: LIST_CHANGED };

  const bulkKey = speakerEmailKey(words);
  const refOf = (r: SpeakerRecipient) =>
    db()
      .collection(COLLECTIONS.submissions)
      .doc(r.submissionId)
      .collection(SUBCOLLECTIONS.contactMessages)
      .doc(`bulk-${bulkKey}`);

  return inLane(async () => {
    const now = input.nowMs ?? Date.now();
    // A press that finds everybody already emailed is not a new broadcast and does not count.
    const held = await db().getAll(...recipients.map(refOf));
    const owed = held.filter((s) => {
      const o = s.exists ? (s.get('outcome') as SubmissionContactMessageDoc['outcome']) : null;
      return o !== 'sent' && o !== 'sending';
    }).length;
    if (owed === 0) {
      return {
        ok: true as const,
        message: `Every one of the ${recipients.length} speaker${recipients.length === 1 ? '' : 's'} already had this message, so nothing was sent again.`,
      };
    }
    const place = await takeBroadcastPlace(input.actor, now);
    if (!place.ok) return place;

    const message = cfpPlainMessage(words.subject, words.text);
    const at = Timestamp.fromMillis(now);
    let sent = 0;
    let already = 0;
    let skipped = 0;
    let failed = 0;

    for (const r of recipients) {
      const ref = refOf(r);
      const mine = await db().runTransaction(async (tx) => {
        const doc = await tx.get(ref);
        const outcome = doc.exists ? (doc.get('outcome') as SubmissionContactMessageDoc['outcome']) : null;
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
      await paceBroadcastMail();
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
    return sent > 0 || (already > 0 && !skipped && !failed)
      ? { ok: true as const, message: parts.join(' ') }
      : { ok: false as const, error: parts.join(' ') };
  });
}
