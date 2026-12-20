'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { OUT_OF_SCOPE, requireSubmissionActor, requireTrackMover } from '@/lib/auth';
import {
  decideMany,
  decideSubmission,
  getSubmission,
  moveSubmissionTrack,
  moveSubmissionType,
  undoDecision,
} from '@/lib/submissions';
import { acceptCfp, contactAuthor, contactDraft, getCfpCall, rejectCfp, type AcceptE2, type AcceptResult } from '@/lib/cfp';
import { assignReviewer, excludeReviewer, liftExclusion, unassignReviewer } from '@/lib/reviewers';
import { isDocId } from '@/lib/team-core';
import { assignRefusal } from '@kgc/scripts/src/lib/review-core';
import { recordError } from '@/lib/errors';
import type { FormState } from '../../../form';
import { editedEmailFrom } from '../edited-email';
import { CFA_BASE } from '../routes';
import { confirmedExactly } from './bulk-confirm';

/**
 * The decisions.
 *
 * ── Notifying is a separate choice, because it is the irreversible half ─────
 *
 * Recording a decision is a field write and can be taken back. The email cannot:
 * a refund can at least be explained, and a message in an author's inbox cannot
 * be recalled by anything in this product. So the screen offers two buttons —
 * decide, and decide *and tell them* — rather than one that quietly does both.
 * A committee that is still deliberating can record every decision and send
 * nothing until it has finished.
 */

function revalidate(id: string): void {
  revalidatePath(`${CFA_BASE}/submissions`);
  revalidatePath(`${CFA_BASE}/submissions/${id}`);
  revalidatePath(CFA_BASE);
}

export async function decideAction(_prev: FormState, formData: FormData): Promise<FormState> {
  // `submissionId`, not `id`: see the warning in `decision-panel.tsx`.
  const id = String(formData.get('submissionId') ?? '');
  // Signed in, and the submission in one of their tracks (T444).
  const actor = await requireSubmissionActor([id]);
  if (!actor) return { error: OUT_OF_SCOPE };
  const verdict = String(formData.get('verdict') ?? '');
  if (!id) return { error: 'No submission was named.' };
  if (verdict !== 'accept' && verdict !== 'reject' && verdict !== 'waitlist') {
    return { error: 'Choose accept, waitlist or reject.' };
  }

  try {
    /*
     * On a call run with the rolling review (T249) Accept and Reject are the
     * same as on the weekly review screen: Accept creates the speaker and
     * mails E2, Reject records and sends nothing. The waiting list keeps the
     * old path, which Min's plan does not use.
     */
    const rolling = await onRollingReview(id);
    if (rolling && verdict === 'waitlist') {
      return { error: 'This call has no waiting list. Accept it, reject it, or leave it for next week.' };
    }
    if (rolling) {
      const r =
        verdict === 'accept'
          ? await acceptCfp({ submissionId: id, actor, e2Edited: editedEmailFrom(formData) })
          : // Changing an acceptance needs the tick box on the page (T262).
            await rejectCfp({ submissionId: id, actor, withdrawAccepted: formData.get('withdraw') === 'on' });
      if (!r.ok) return { error: r.error };
      revalidate(id);
      return { ok: true, message: r.message };
    }

    const result = await decideSubmission({
      id,
      accept: verdict === 'accept',
      waitlist: verdict === 'waitlist',
      note: String(formData.get('note') ?? '') || undefined,
      /*
       * The checkbox is the *only* thing that sends mail. It is unticked by
       * default, so a mis-click records a decision rather than announcing one.
       */
      notify: formData.get('notify') === 'on',
      actor,
    });

    if (!result.ok) return { error: result.error };
    revalidate(id);
    return { ok: true, message: result.message };
  } catch (err) {
    recordError('submission.decide', err);
    return { error: 'Could not record the decision. Reload the page to see what was saved.' };
  }
}

/**
 * Undo, which is a field delete rather than a third status.
 *
 * ⚠️ It cannot un-send the acceptance email, and the confirmation says so.
 * Nothing can, and a button that silently left the author holding a message
 * saying they were accepted would be worse than no button.
 */
export async function undoDecisionAction(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  const actor = await requireSubmissionActor([id]);
  if (!actor || !id) return;

  const result = await undoDecision({ id, actor });
  revalidate(id);

  /*
   * The outcome travels back as a query parameter rather than as returned
   * state, because this action is bound to `ConfirmButton`, which takes a
   * `void` action so that it can live inside a `<details>` rather than a
   * modal. Swallowing a failure here would leave the organizer looking at a
   * decision they believe they removed.
   */
  if (!result.ok) {
    recordError('submission.undoDecision', new Error(result.error));
    // The reason travels in the URL rather than being flattened to "error":
    // the one an organizer actually hits is "this is already on the agenda",
    // which names the next thing to do, and a generic failure would not.
    redirect(
      `${CFA_BASE}/submissions/${id}?undo=${encodeURIComponent(result.error.slice(0, 240))}`,
    );
  }
  redirect(`${CFA_BASE}/submissions/${id}?undo=ok`);
}

/**
 * The same decision for every ticked row.
 *
 * The ids arrive from checkboxes in the table, tied to this form by the HTML
 * `form` attribute, so the table stays a table and the bar stays one form. The
 * notify box has the same default and the same warning as the single decision:
 * here it is one press for many inboxes.
 */
export async function bulkDecideAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const ids = formData.getAll('ids').map(String).filter(Boolean);
  // Every ticked row has to be in one of their tracks, or none is touched (T444).
  const actor = await requireSubmissionActor(ids);
  if (!actor) return { error: 'One of the ticked submissions is not in a track you manage. Nothing was changed.' };

  const verdict = String(formData.get('verdict') ?? '');
  if (ids.length === 0) return { error: 'Tick at least one submission first.' };
  if (verdict !== 'accept' && verdict !== 'reject' && verdict !== 'waitlist') {
    return { error: 'Choose accept, waitlist or reject.' };
  }

  try {
    const rolling = ids.length > 0 && (await onRollingReview(ids[0]));
    if (rolling && verdict === 'waitlist') {
      return { error: 'This call has no waiting list. Accept or reject the ticked submissions, or leave them.' };
    }
    if (rolling) {
      const unique = [...new Set(ids)].slice(0, 200);
      /*
       * On the rolling review Accept emails every author at once, whatever
       * any box says (T262). The bar asks first and names who will be
       * accepted, and posts those ids; if the ticks are not exactly those,
       * they changed since, and nothing is sent (T619).
       */
      if (verdict === 'accept' && !confirmedExactly(unique, formData.getAll('confirmIds').map(String))) {
        return {
          error: `The ticked submissions are not the ones you confirmed. Press Accept ticked again to check who will be emailed. Nothing was changed.`,
        };
      }
      let done = 0;
      const refused: string[] = [];
      const e2: Partial<Record<AcceptE2, number>> = {};
      for (const submissionId of unique) {
        const r =
          verdict === 'accept' ? await acceptCfp({ submissionId, actor }) : await rejectCfp({ submissionId, actor });
        if (r.ok) done++;
        else refused.push(r.error);
        const kind = (r as AcceptResult).e2;
        if (kind) e2[kind] = (e2[kind] ?? 0) + 1;
      }
      revalidatePath(`${CFA_BASE}/submissions`);
      revalidatePath(CFA_BASE);
      if (done === 0) return { error: `Nothing was changed. ${refused[0] ?? ''}` };
      const head = `${done} submission${done === 1 ? '' : 's'} ${verdict === 'accept' ? 'accepted.' : 'rejected; nothing was sent.'}`;
      return {
        ok: true,
        message:
          [head, ...(verdict === 'accept' ? acceptOutcomes(e2) : [])].join(' ') +
          (refused.length ? ` ${refused.length} left unchanged: ${refused[0]}` : ''),
      };
    }

    const result = await decideMany({
      ids,
      accept: verdict === 'accept',
      waitlist: verdict === 'waitlist',
      note: String(formData.get('note') ?? '') || undefined,
      notify: formData.get('notify') === 'on',
      actor,
    });
    if (!result.ok) return { error: result.error };

    revalidatePath(`${CFA_BASE}/submissions`);
    revalidatePath(CFA_BASE);
    return { ok: true, message: result.message };
  } catch (err) {
    recordError('submission.bulkDecide', err);
    return { error: 'Could not record the decisions. Reload the list to see what was saved.' };
  }
}

/** Keep one reviewer away from this submission, whether or not they hold it yet. */
export async function excludeReviewerAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const submissionId = String(formData.get('submissionId') ?? '');
  const actor = await requireSubmissionActor([submissionId]);
  if (!actor) return { error: OUT_OF_SCOPE };
  const reviewerId = String(formData.get('reviewerId') ?? '');
  if (!submissionId || !reviewerId) return { error: 'Choose a reviewer.' };

  const result = await excludeReviewer({
    submissionId,
    reviewerId,
    note: String(formData.get('note') ?? '') || undefined,
    actor,
  });
  if (!result.ok) return { error: result.error };

  revalidate(submissionId);
  revalidatePath(`${CFA_BASE}/reviewers`);
  return { ok: true, message: result.message };
}

/**
 * Give one reviewer this submission (T446). The program chair's Reviewers
 * screen does this for the whole call; here it is one submission, and a track
 * owner may do it for a submission in their own tracks. They do not have to:
 * nothing waits on it. The reviewer must be on the committee already; the
 * committee itself stays the program chair's.
 */
export async function assignHereAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const submissionId = String(formData.get('submissionId') ?? '');
  const actor = await requireSubmissionActor([submissionId]);
  if (!actor) return { error: OUT_OF_SCOPE };
  const reviewerId = String(formData.get('reviewerId') ?? '');
  if (!isDocId(submissionId)) return { error: OUT_OF_SCOPE };
  if (!isDocId(reviewerId)) return { error: 'Choose a reviewer.' };
  try {
    const result = await assignReviewer({
      submissionId,
      reviewerId,
      by: 'manual',
      actor,
      activeOnly: true,
      overLimit: formData.get('overLimit') === 'on',
    });
    if (!result.ok) return assignRefusal(result, reviewerId);
    revalidate(submissionId);
    revalidatePath(`${CFA_BASE}/reviewers`);
    return { ok: true, message: result.message };
  } catch (err) {
    recordError('submission.assignHere', err);
    return { error: 'Could not assign the reviewer.' };
  }
}

/** Take a reviewer back off this submission, while they have not scored it (T446). */
export async function unassignHereAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const submissionId = String(formData.get('submissionId') ?? '');
  const actor = await requireSubmissionActor([submissionId]);
  if (!actor) return { error: OUT_OF_SCOPE };
  const reviewerId = String(formData.get('reviewerId') ?? '');
  if (!isDocId(submissionId)) return { error: OUT_OF_SCOPE };
  if (!isDocId(reviewerId)) return { error: 'Choose a reviewer.' };
  const result = await unassignReviewer({ submissionId, reviewerId, actor });
  if (!result.ok) return { error: result.error };
  revalidate(submissionId);
  revalidatePath(`${CFA_BASE}/reviewers`);
  return { ok: true, message: result.message };
}

export async function liftExclusionAction(formData: FormData): Promise<void> {
  const submissionId = String(formData.get('submissionId') ?? '');
  const actor = await requireSubmissionActor([submissionId]);
  if (!actor) return;
  const reviewerId = String(formData.get('reviewerId') ?? '');
  if (!submissionId || !reviewerId) return;

  const result = await liftExclusion({ submissionId, reviewerId, actor });
  if (!result.ok) recordError('reviewer.liftExclusion', new Error(result.error));
  revalidate(submissionId);
  revalidatePath(`${CFA_BASE}/reviewers`);
}

/** The bulk Accept's real outcomes, one sentence per kind that happened (T258 #6). */
function acceptOutcomes(n: Partial<Record<AcceptE2, number>>): string[] {
  const k = (v: number, one: string, many: string) => `${v} ${v === 1 ? one : many}`;
  const out: string[] = [];
  if (n.sent) out.push(`${k(n.sent, 'author was', 'authors were')} emailed their acceptance.`);
  if (n.held) out.push(`${k(n.held, 'acceptance email waits', 'acceptance emails wait')} for the decision send after the close.`);
  if (n.failed) out.push(`${k(n.failed, 'acceptance email', 'acceptance emails')} did not go and ${n.failed === 1 ? 'is' : 'are'} retried every hour.`);
  if (n.skipped) out.push(`Email is not switched on, so ${k(n.skipped, 'author was', 'authors were')} not told.`);
  if (n['no-author']) out.push(`${k(n['no-author'], 'has', 'have')} no author on file, so nobody was emailed.`);
  if (n.already) out.push(`${k(n.already, 'was', 'were')} already accepted and not emailed again.`);
  return out;
}

/** Whether a submission's call runs Min's rolling review. */
async function onRollingReview(submissionId: string): Promise<boolean> {
  const sub = await getSubmission(submissionId);
  if (!sub) return false;
  return Boolean((await getCfpCall(sub.callId))?.enabled);
}

/** What the "Contact the author" dialog opens with (T378). Reads only. */
export async function contactDraftAction(
  submissionId: string,
): Promise<{ ok: true; to: string; subject: string; text: string } | { ok: false; error: string }> {
  if (!(await requireSubmissionActor([submissionId]))) return { ok: false, error: OUT_OF_SCOPE };
  try {
    return await contactDraft(submissionId);
  } catch (err) {
    recordError('cfp.contactDraft', err);
    return { ok: false, error: 'Could not load the author. Reload and try again.' };
  }
}

/**
 * Send the message (T378). Revalidates only the submission page, whose
 * "Messages sent" list it adds to; the weekly review row it may be sent from
 * keeps its place, because nothing about the talk's place changed.
 */
export async function contactAuthorAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const submissionId = String(formData.get('submissionId') ?? '');
  const actor = await requireSubmissionActor([submissionId]);
  if (!actor) return { error: OUT_OF_SCOPE };
  if (!submissionId) return { error: 'No submission was named.' };
  try {
    const r = await contactAuthor({
      submissionId,
      subject: String(formData.get('subject') ?? ''),
      text: String(formData.get('text') ?? ''),
      actor,
    });
    revalidatePath(`${CFA_BASE}/submissions/${submissionId}`);
    return r.ok ? { ok: true, message: r.message } : { error: r.error };
  } catch (err) {
    recordError('cfp.contact', err);
    return { error: 'Could not send the message. Check the Email Log before sending again.' };
  }
}

/**
 * Move a submission to another track of its call (T444). Owners and the
 * program chair only: a track owner is sent home before anything is read.
 * The track owner of the old track loses sight of it at once, and the owner of
 * the new track sees it on their next page.
 */
export async function moveTrackAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await requireTrackMover();
  const submissionId = String(formData.get('submissionId') ?? '');
  const trackId = String(formData.get('trackId') ?? '');
  // On a call that does not ask for a track, the session type is the track (T446).
  const sessionType = String(formData.get('sessionType') ?? '');
  if (!submissionId) return { error: 'No submission was named.' };
  if (!trackId && !sessionType) return { error: 'Choose the track to move it to.' };
  try {
    const r = sessionType
      ? await moveSubmissionType({ id: submissionId, sessionType, actor })
      : await moveSubmissionTrack({ id: submissionId, trackId, actor });
    if (!r.ok) return { error: r.error };
    revalidate(submissionId);
    revalidatePath(`${CFA_BASE}/review`);
    revalidatePath(`${CFA_BASE}/speakers`);
    return { ok: true, message: r.message };
  } catch (err) {
    recordError('submission.moveTrack', err);
    return { error: 'Could not move it. Reload the page to see which track it is on.' };
  }
}
