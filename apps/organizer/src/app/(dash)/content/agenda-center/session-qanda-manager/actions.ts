'use server';

import { revalidatePath } from 'next/cache';
import { COLLECTIONS, SUBCOLLECTIONS, qaAutoApproveFor, type SessionDoc } from '@kgc/shared';
import { appendAudit } from '@/lib/audit';
import { requireOrganizer } from '@/lib/auth';
import { db } from '@/lib/firestore';
import { recordError } from '@/lib/errors';
import { ROUTES } from '@/lib/nav';
import { isDocId } from '@/lib/team-core';

/**
 * Q&A settings and question moderation.
 *
 * Whova's version says a moderator's powers are exactly three: hide a question,
 * pin it, mark it answered. Two of those are here. **Pinning is not**, and that
 * is deliberate rather than unfinished — it needs a field on the question, a
 * rule saying who may write it, and a row in the app's board to render it in.
 * None of the three exists, and a pin nobody in the room can see is not a pin.
 */

export async function setQaSettingsAction(formData: FormData): Promise<void> {
  const actor = await requireOrganizer();
  const id = String(formData.get('id') ?? '');
  const field = String(formData.get('field') ?? '');
  const next = String(formData.get('next') ?? '') === 'true';
  if (!id || (field !== 'qaEnabled' && field !== 'pollsEnabled')) return;

  try {
    const ref = db().collection(COLLECTIONS.sessions).doc(id);
    await ref.update({ [field]: next, updatedAt: new Date() });
    await appendAudit({
      actor,
      action: 'session.qaSettings',
      targetPath: ref.path,
      targetId: id,
      before: { [field]: !next },
      after: { [field]: next },
    });
  } catch (err) {
    recordError('session.qaSettings', err);
  }

  revalidatePath(ROUTES.qaManager);
}

export async function moderateQuestionAction(formData: FormData): Promise<void> {
  const actor = await requireOrganizer();
  const sessionId = String(formData.get('sessionId') ?? '');
  const id = String(formData.get('id') ?? '');
  const state = String(formData.get('state') ?? '');
  if (!sessionId || !id) return;
  if (!['approved', 'hidden', 'answered'].includes(state)) return;

  try {
    const ref = db()
      .collection(COLLECTIONS.sessions)
      .doc(sessionId)
      .collection(SUBCOLLECTIONS.questions)
      .doc(id);

    const before = (await ref.get()).data()?.state ?? 'pending';
    await ref.update({
      state,
      // `answered` is a separate boolean on the model, kept in step so the app
      // can style an answered question without parsing the state machine.
      answered: state === 'answered',
    });

    await appendAudit({
      actor,
      action: 'moderation.setStatus',
      targetPath: ref.path,
      targetId: id,
      before: { state: before },
      after: { state, kind: 'question' },
    });
  } catch (err) {
    recordError('moderation.question', err);
  }

  revalidatePath(ROUTES.qaManager);
}

/**
 * "Approve questions automatically" for one session (T597). On the Session
 * Q&A Manager and in the session editor; the same audited action in both.
 *
 * Turning it on stamps `qaAutoApproveFrom`, so the server sweep approves only
 * questions asked from now on and leaves the existing queue to a moderator.
 * Turning it off leaves the stamp; the switch is what the rules read.
 */
export async function setQaAutoApproveAction(formData: FormData): Promise<void> {
  const actor = await requireOrganizer();
  const id = String(formData.get('sessionId') ?? '');
  const on = String(formData.get('on') ?? '') === 'true';
  if (!isDocId(id)) return;

  try {
    const ref = db().collection(COLLECTIONS.sessions).doc(id);
    const snap = await ref.get();
    if (!snap.exists) return;
    const was = qaAutoApproveFor(snap.data() as SessionDoc);
    if (was !== on) {
      const now = new Date();
      await ref.update(on ? { qaAutoApprove: true, qaAutoApproveFrom: now, updatedAt: now } : { qaAutoApprove: false, updatedAt: now });
      await appendAudit({
        actor,
        action: on ? 'session.qaAutoApproveOn' : 'session.qaAutoApproveOff',
        targetPath: ref.path,
        targetId: id,
        before: { qaAutoApprove: was },
        after: { qaAutoApprove: on },
      });
    }
  } catch (err) {
    recordError('session.qaAutoApprove', err);
  }

  revalidatePath(ROUTES.qaManager);
  revalidatePath('/tools/moderator-tools/moderate-session-qanda');
  revalidatePath(`${ROUTES.sessionManager}/${id}`);
}
