import 'server-only';

import { revalidatePath } from 'next/cache';
import { randomUUID } from 'node:crypto';
import { COLLECTIONS, EVENT_ID } from '@kgc/shared';
import { emailEnabled, sendBulkMessage, sendOutcomeMessage } from '@kgc/scripts/src/lib/email';
import { appendAudit } from '@/lib/audit';
import { reauthenticate, requireAccess } from '@/lib/auth';
import { db } from '@/lib/firestore';
import { recordError } from '@/lib/errors';
import { AUDIENCES, resolveAudience, type AudienceId } from '@/lib/messaging';
import { canMessageAudience, NOT_YOURS } from '@/lib/messaging-access';
import { ROUTES } from '@/lib/nav';
import { startBulkSend } from '@/lib/send-jobs';
import { bulkCampaignId } from '@/lib/send-jobs-core';

/**
 * Sending a bulk message.
 *
 * ── This is the second-most dangerous button in the product ─────────────────
 *
 * A refund moves money and can at least be explained. **An email cannot be
 * recalled at all.** Forty-five speakers receiving a half-finished draft, or the
 * wrong segment receiving a chase-up they already answered, is unfixable — the
 * only remedy is a second email apologising for the first.
 *
 * Four guards, each aimed at a specific way this goes wrong:
 *
 *   1. **A typed recipient count.** Not a checkbox. The organizer types the
 *      number of people who will receive it, which forces them to read it —
 *      and reading it is what catches "I meant to pick the incomplete-profiles
 *      segment and this says 45".
 *   2. **A cooldown** between two different messages, checked against the
 *      newest campaign in Firestore rather than anything in this process, so
 *      it survives a reload and a second tab.
 *   3. **A test send to yourself**, which is a different code path from the real
 *      one only in its recipient list.
 *   4. **An audit entry** naming who sent what to how many.
 *
 * ── The send runs in the background ─────────────────────────────────────────
 *
 * The press starts a job (`lib/send-jobs.ts`) and returns; the screen shows its
 * progress. The campaign id comes from the audience and the message, so a
 * second press of the same message resumes it and nobody reached gets a second
 * copy. Every send is paced under the provider's rate limit in `email.ts`.
 */

export interface MessageState {
  ok?: boolean;
  message?: string;
  error?: string;
  /** Echoed back so a failed send does not blank what the organizer typed. */
  keep?: { subject: string; body: string };
  /** The background send this press started or found, for the progress line. */
  campaignId?: string;
}

/** Two minutes. Long enough that a double-submit cannot be an accident. */
const COOLDOWN_MS = 120_000;

/**
 * A cap, not a rate limit.
 *
 * Every audience here is in the tens. If a send ever resolves to more than this
 * it means a segment filter silently did nothing, and mailing four hundred
 * people to find that out is the wrong way round.
 */
const MAX_RECIPIENTS = 200;

/**
 * The whole bulk send, behind both server actions: the shared one on Message
 * Speakers and Message Exhibitors, and the sponsors-only one that Message
 * Sponsors imports (`content/sponsor-center/message-sponsors/actions.ts`).
 * `onlyAudience` pins the audience whatever the form says.
 *
 * The role check is here, inside, and not only in the path guard: sending to
 * an audience needs that audience's screen (`messaging-access.ts`, T525).
 */
export async function runBulkMessage(formData: FormData, onlyAudience?: AudienceId): Promise<MessageState> {
  const access = await requireAccess();
  const actor = access.email;

  const audienceId = (onlyAudience ?? String(formData.get('audience') ?? '')) as AudienceId;
  const segment = String(formData.get('segment') ?? 'all');
  const subject = String(formData.get('subject') ?? '').trim();
  const body = String(formData.get('body') ?? '').trim();
  const confirmCount = String(formData.get('confirmCount') ?? '').trim();
  const passphrase = String(formData.get('passphrase') ?? '');
  const testOnly = formData.get('testOnly') === 'on';
  const testAddress = String(formData.get('testAddress') ?? '').trim();

  const keep = { subject, body };
  const audience = Object.hasOwn(AUDIENCES, audienceId) ? AUDIENCES[audienceId] : undefined;
  if (!audience) return { error: 'Unknown audience.', keep };
  if (!canMessageAudience(access.roles, audienceId)) return { error: NOT_YOURS, keep };

  if (subject.length < 3) return { error: 'Give the message a subject line.', keep };
  if (body.length < 10) return { error: 'The message body is empty.', keep };

  if (!emailEnabled()) {
    return {
      error:
        'No email provider is configured on this deployment (RESEND_API_KEY is unset), so ' +
        'nothing can be sent. Every attempt would be logged as skipped.',
      keep,
    };
  }

  // ── The test send: same code, one recipient ──────────────────────────────
  if (testOnly) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(testAddress)) {
      return { error: 'Enter a valid address to send the test to.', keep };
    }
    // Never throws; the outcome is what the screen reports (T258 #4).
    const outcome = await sendBulkMessage(db(), {
      to: testAddress,
      name: 'there',
      subject: `[TEST] ${subject}`,
      body,
      campaignId: `test_${randomUUID()}`,
      actor,
    });
    const message = sendOutcomeMessage({
      outcome,
      to: testAddress,
      sent: `Test sent to ${testAddress}. Nothing went to any ${audience.noun}.`,
      fallback: `Check the transaction log for the reason. Nothing went to any ${audience.noun}.`,
    });
    return outcome === 'sent' ? { ok: true, message, keep } : { error: message, keep };
  }

  // ── The real send ────────────────────────────────────────────────────────
  const { recipients, withoutEmail } = await resolveAudience(audienceId, segment);

  if (recipients.length === 0) {
    return { error: `That segment matches nobody with an email address on file.`, keep };
  }
  if (recipients.length > MAX_RECIPIENTS) {
    return {
      error: `That resolves to ${recipients.length} people, above the ${MAX_RECIPIENTS} cap. A segment filter has probably not applied.`,
      keep,
    };
  }

  if (!(await reauthenticate(passphrase))) {
    return { error: 'That confirmation code is not right, or it has expired. Nothing has been sent.', keep };
  }

  if (Number(confirmCount) !== recipients.length) {
    return {
      error: `Type ${recipients.length} to confirm. That is how many ${audience.noun} will receive this.`,
      keep,
    };
  }

  /*
   * Derived from the audience and the message, so a second press of the same
   * message resumes this campaign instead of mailing everybody again (T258
   * #16). The send runs in the background; see `lib/send-jobs.ts`.
   */
  const campaignId = bulkCampaignId({
    kind: 'message',
    audience: `${audienceId}/${segment}`,
    subject,
    body,
  });

  const recent = await lastCampaignAt(campaignId);
  if (recent && Date.now() - recent < COOLDOWN_MS) {
    const wait = Math.ceil((COOLDOWN_MS - (Date.now() - recent)) / 1000);
    return {
      error: `A different message went out ${Math.round((Date.now() - recent) / 1000)}s ago. Wait ${wait}s.`,
      keep,
    };
  }

  let started;
  try {
    started = await startBulkSend({
      store: db(),
      campaignId,
      kind: 'message',
      audience: audienceId,
      label: audience.noun,
      subject,
      actor,
      recipients,
      send: (r, ctx) =>
        sendBulkMessage(db(), {
          to: r.email,
          name: r.name,
          subject,
          body,
          campaignId: ctx.campaignId,
          issuedAt: ctx.issuedAt,
          actor,
        }),
      onError: (err) => recordError('message.send', err),
    });
  } catch (err) {
    recordError('message.start', err);
    return {
      error: 'The send could not start: the list of people already mailed could not be read. Nothing was sent. Try again in a minute.',
      keep,
    };
  }

  if (!started.started) {
    return started.reason === 'busy'
      ? { ok: true, message: 'This message is already sending. Its progress is below. Nobody gets it twice.', campaignId }
      : {
          error: `Every one of these ${audience.noun} already has this message (${started.alreadySent} sent). Nothing was sent again. Change the subject or the message to send a new one.`,
          keep,
        };
  }
  void started.done;

  await appendAudit({
    actor,
    action: 'message.send',
    targetPath: `${COLLECTIONS.sendJobs}/${campaignId}`,
    targetId: campaignId,
    before: {},
    after: {
      audience: audienceId,
      segment,
      subject,
      recipients: started.total,
      alreadySent: started.alreadySent,
      sending: started.todo,
      resumed: started.resumed,
    },
  });

  revalidatePath(ROUTES.messageSpeakers);
  revalidatePath(ROUTES.messageSponsors);
  revalidatePath(ROUTES.transactionHistory);

  return {
    ok: true,
    campaignId,
    message:
      (started.resumed
        ? `Resuming: ${started.alreadySent} already have it, sending to the other ${started.todo} ${audience.noun}.`
        : `Sending to ${started.todo} ${audience.noun}.`) +
      (withoutEmail > 0
        ? ` ${withoutEmail} had no email address on file and get nothing. They are listed below.`
        : ''),
  };
}

/**
 * Newest bulk send of a different message, epoch ms, or null. Read from
 * Firestore so it survives a reload. The campaign being resumed and test
 * sends do not count: pressing Send again on an interrupted message is the
 * fix, not a second blast.
 */
async function lastCampaignAt(except: string): Promise<number | null> {
  try {
    // `COLLECTIONS` and `EVENT_ID` used to be pulled in with a dynamic import
    // here because this file imported neither at the top. It does now, and a
    // local re-binding of the same two names would shadow them.
    const snap = await db()
      .collection(COLLECTIONS.emailLog)
      .where('eventId', '==', EVENT_ID)
      .where('template', '==', 'bulk-message')
      .get();

    let newest = 0;
    for (const d of snap.docs) {
      const campaign = String(d.get('campaignId') ?? '');
      if (campaign === except || campaign.startsWith('test_')) continue;
      const at = d.data().at;
      const ms = at?.toDate?.().getTime?.() ?? 0;
      if (ms > newest) newest = ms;
    }
    return newest || null;
  } catch (err) {
    // A cooldown that cannot be read must not block a send during an event.
    recordError('message.cooldown', err);
    return null;
  }
}

