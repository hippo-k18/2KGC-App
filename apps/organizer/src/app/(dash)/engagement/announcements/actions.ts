'use server';

import { revalidatePath } from 'next/cache';
import { randomUUID } from 'node:crypto';
import {
  COLLECTIONS,
  TIME_ZONE,
  isEmailMode,
  localWallClockToIso,
  parseAnnouncementAudience,
  scheduleProblem,
  type AnnouncementAudience,
} from '@kgc/shared';
import { sendBulkMessage, sendOutcomeMessage } from '@kgc/scripts/src/lib/email';
import { reauthenticate, requireOrganizer } from '@/lib/auth';
import { appendAudit } from '@/lib/audit';
import { db } from '@/lib/firestore';
import { recordError } from '@/lib/errors';
import { ROUTES } from '@/lib/nav';
import {
  deleteDraft,
  lastSentAtMs,
  resolveRecipients,
  saveDraft,
  scheduleDraft,
  sendNow,
  unschedule,
} from '@/lib/announcement-delivery';
import { wallClockLabel } from '@/lib/announcement-core';

export interface SendState {
  ok?: boolean;
  message?: string;
  error?: string;
  pushNote?: string;
  /** The background email send this press started, for the progress line. */
  campaignId?: string;
  /** The draft this form is now editing, after a first save. */
  id?: string;
  /** It went out or was scheduled, so the form starts over. */
  done?: boolean;
}

/**
 * The most dangerous button in the product: it reaches people's phones and
 * inboxes and cannot be recalled. The guards:
 *
 *  - an explicit confirmation checkbox, so "send" is never one stray click;
 *  - a 60-second cooldown against the newest announcement, checked in
 *    Firestore so it survives a reload and a second tab;
 *  - an emailed confirmation code whenever it will email anybody, as for every
 *    other mass send (`reauthenticate()`), asked for when it is scheduled, not
 *    when the timer sends it;
 *  - a scheduled time is entered and shown in the event's time zone, said in
 *    words beside the box, which is the defence against the 6am
 *    wrong-timezone blast the research flags as a common real failure.
 */
const COOLDOWN_MS = 60_000;

function readAudience(formData: FormData): AnnouncementAudience | { error: string } {
  return parseAnnouncementAudience({
    kind: String(formData.get('recipients') ?? 'everyone'),
    ticketTypes: formData.getAll('ticketType').map(String),
    categoryIds: formData.getAll('categoryId').map(String),
    segment: String(formData.get('segment') ?? ''),
  });
}

export async function submitAnnouncementAction(
  _prev: SendState,
  formData: FormData,
): Promise<SendState> {
  const actor = await requireOrganizer();

  const intent = String(formData.get('intent') ?? 'send');
  const id = String(formData.get('draftId') ?? '').trim() || undefined;
  const title = String(formData.get('title') ?? '').trim();
  const body = String(formData.get('body') ?? '').trim();
  const push = formData.get('push') === 'on';
  const emailRaw = String(formData.get('email') ?? 'none');
  const when = String(formData.get('when') ?? 'now');
  const sendAtLocal = String(formData.get('sendAt') ?? '').trim();
  const audienceLabel = String(formData.get('audienceLabel') ?? '').trim();
  const confirmed = formData.get('confirm') === 'on';
  const code = String(formData.get('passphrase') ?? '');

  if (!title) return { error: 'Subject is required.', id };
  if (!body) return { error: 'Body is required.', id };
  if (title.length > 120 || body.length > 2000) return { error: 'The subject or body is too long.', id };
  if (!isEmailMode(emailRaw)) return { error: 'Choose whether to email it.', id };
  const email = emailRaw;
  const audience = readAudience(formData);
  if ('error' in audience) return { error: audience.error, id };

  try {
    // ── Test email to yourself: nothing is saved, nobody else gets it ───────
    if (intent === 'test') {
      const outcome = await sendBulkMessage(db(), {
        to: actor,
        name: 'there',
        subject: `[TEST] ${title}`,
        body,
        campaignId: `test_${randomUUID()}`,
        actor,
      });
      const message = sendOutcomeMessage({
        outcome,
        to: actor,
        sent: `Test email sent to ${actor}. Nobody else received it.`,
        fallback: 'Check the transaction log for the reason. Nobody else received it.',
      });
      return outcome === 'sent' ? { ok: true, message, id } : { error: message, id };
    }

    const saved = await saveDraft(db(), {
      id,
      title,
      body,
      audience,
      audienceLabel: audienceLabel || 'Everyone in the app',
      push,
      email,
      actor,
    });
    if (!saved.ok) return { error: saved.error, id };
    const draftId = saved.id;

    if (intent === 'draft') {
      await appendAudit({
        actor,
        action: 'announcement.draft',
        targetPath: `${COLLECTIONS.announcementQueue}/${draftId}`,
        targetId: draftId,
        before: {},
        after: { title, audience: audienceLabel, push, email },
      });
      revalidatePath(ROUTES.announcements);
      return { ok: true, message: 'Saved to drafts.', id: draftId };
    }

    // ── Send or schedule ────────────────────────────────────────────────────
    if (!confirmed) {
      return { error: 'Tick the confirmation box. An announcement cannot be recalled once it is sent.', id: draftId };
    }

    const reach = await resolveRecipients(db(), audience, email);
    if (reach.appUids.length === 0 && reach.emails.length === 0 && audience.kind !== 'everyone') {
      return { error: 'Nobody is in that audience yet, so there is nobody to send it to.', id: draftId };
    }
    if (email !== 'none' && reach.emails.length > 0 && !(await reauthenticate(code))) {
      return {
        error: 'This emails people, so it needs a confirmation code. That code is not right, or it has expired.',
        id: draftId,
      };
    }

    if (when === 'schedule') {
      const iso = localWallClockToIso(sendAtLocal, TIME_ZONE);
      const sendAtMs = iso ? Date.parse(iso) : Number.NaN;
      const problem = scheduleProblem(sendAtMs, Date.now());
      if (problem) return { error: problem, id: draftId };
      const scheduled = await scheduleDraft(db(), draftId, new Date(sendAtMs), actor);
      if (!scheduled.ok) return { error: scheduled.error, id: draftId };
      await appendAudit({
        actor,
        action: 'announcement.schedule',
        targetPath: `${COLLECTIONS.announcementQueue}/${draftId}`,
        targetId: draftId,
        before: {},
        after: { title, audience: audienceLabel, push, email, sendAt: sendAtLocal, timeZone: TIME_ZONE },
      });
      revalidatePath(ROUTES.announcements);
      return {
        ok: true,
        message: `Scheduled for ${wallClockLabel(sendAtLocal)} New York time.`,
        done: true,
      };
    }

    const last = await lastSentAtMs(db());
    if (last !== null) {
      const since = Date.now() - last;
      if (since < COOLDOWN_MS) {
        return {
          error: `The last announcement went out ${Math.round(since / 1000)}s ago. Wait ${Math.ceil(
            (COOLDOWN_MS - since) / 1000,
          )}s. A double send looks like spam on the receiving phone.`,
          id: draftId,
        };
      }
    }

    const sent = await sendNow(db(), draftId, actor, {
      onError: (err) => recordError('announcement.email', err),
    });
    if (!sent.ok) return { error: `Not sent: ${sent.error}`, id: draftId };

    await appendAudit({
      actor,
      action: 'announcement.create',
      targetPath: `${COLLECTIONS.announcementQueue}/${draftId}`,
      targetId: draftId,
      before: {},
      after: {
        title,
        body,
        audience: audienceLabel,
        push,
        email,
        app: sent.doc.recipients?.app ?? 0,
        emailed: sent.doc.recipients?.email ?? 0,
      },
    });

    revalidatePath(ROUTES.announcements);
    revalidatePath(ROUTES.warRoom);

    const app = sent.doc.recipients?.app ?? 0;
    const mailed = sent.doc.recipients?.email ?? 0;
    const parts = [
      audience.kind === 'everyone'
        ? 'Sent. It is on every attendee’s home screen now.'
        : `Sent to ${app} ${app === 1 ? 'person' : 'people'} in the app.`,
      email !== 'none'
        ? sent.doc.emailNote ?? `Emailing ${mailed} ${mailed === 1 ? 'address' : 'addresses'} in the background.`
        : '',
    ];
    return {
      ok: true,
      done: true,
      message: parts.filter(Boolean).join(' '),
      pushNote: sent.doc.pushNote,
      campaignId: sent.doc.emailNote ? undefined : sent.doc.emailCampaignId,
    };
  } catch (err) {
    recordError('announcement.create', err);
    return { error: err instanceof Error ? err.message : 'Send failed.', id };
  }
}

/** Scheduled → draft, from the Scheduled table. */
export async function unscheduleAction(formData: FormData): Promise<void> {
  const actor = await requireOrganizer();
  const id = String(formData.get('id') ?? '').trim();
  if (!id) return;
  try {
    const r = await unschedule(db(), id, actor);
    if (r.ok) {
      await appendAudit({
        actor,
        action: 'announcement.unschedule',
        targetPath: `${COLLECTIONS.announcementQueue}/${id}`,
        targetId: id,
        before: { status: 'scheduled' },
        after: { status: 'draft' },
      });
    }
  } catch (err) {
    recordError('announcement.unschedule', err);
  }
  revalidatePath(ROUTES.announcements);
}

/** Delete a draft, from the Drafts table. */
export async function deleteDraftAction(formData: FormData): Promise<void> {
  const actor = await requireOrganizer();
  const id = String(formData.get('id') ?? '').trim();
  if (!id) return;
  try {
    const r = await deleteDraft(db(), id);
    if (r.ok) {
      await appendAudit({
        actor,
        action: 'announcement.delete',
        targetPath: `${COLLECTIONS.announcementQueue}/${id}`,
        targetId: id,
        before: { status: 'draft' },
        after: {},
      });
    }
  } catch (err) {
    recordError('announcement.delete', err);
  }
  revalidatePath(ROUTES.announcements);
}
