import 'server-only';

import { createHash } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID, type CallDoc, type RubricCriterionDef } from '@kgc/shared';
import {
  DEFAULT_RUBRIC,
  MAX_CRITERIA,
  criterionId,
  orderedRubric,
  validateCriterion,
} from '@kgc/scripts/src/lib/review-core';
import { appendAudit } from './audit';
import { recordError } from './errors';
import { db } from './firestore';

/**
 * The scoring criteria on a call: what reviewers mark each submission against.
 *
 * `CallDoc.rubric` is read by the reviewer's page on the website every time it
 * renders and by `saveReview` inside the transaction that accepts a score, so a
 * change here reaches a reviewer on their next page load.
 *
 * ── Editing after scores exist ─────────────────────────────────────────────
 *
 * The id is assigned once and scores are stored under it, so renaming a
 * criterion keeps its scores. Changing a *scale* under scores already given
 * would not: a 4 on 1 to 5 is not a 4 on 1 to 10, and every overall worked out
 * from it would be wrong without anything looking wrong. So once any review of
 * the call has been submitted, the scale of an existing criterion is refused,
 * and so is removing one. Adding one is allowed, and the screen says what it
 * costs: reviews already in keep the overall they were given.
 */

export type RubricResult =
  | { ok: true; message: string; /** The saved criterion's `criterionVersion()`, on a save. */ version?: string }
  | { ok: false; error: string };

const STALE =
  'This criterion was changed since you opened it, so nothing was saved. Reload the page to see the changes, then make yours again.';

/**
 * What a criterion said when an edit form was opened: its name, description and
 * scale, hashed. The form sends it back and a save is refused when the stored
 * criterion no longer matches (T619), so a form left open cannot undo a later
 * edit. Order is left out on purpose: moving a criterion does not make an open
 * form stale.
 */
export function criterionVersion(c: Pick<RubricCriterionDef, 'label' | 'description' | 'min' | 'max'>): string {
  return createHash('sha256')
    .update(JSON.stringify([c.label, c.description ?? '', c.min, c.max]))
    .digest('hex')
    .slice(0, 16);
}

/**
 * `criterionVersion()` of what an edit form showed, posted as `seen`: a JSON
 * object of the boxes' text (`criteria-forms.tsx`). '' when it is missing or
 * malformed, which no stored criterion matches, so the save is refused.
 */
export function seenVersion(raw: unknown): string {
  if (typeof raw !== 'string' || !raw) return '';
  try {
    const seen = JSON.parse(raw) as Record<string, unknown>;
    const text = (k: string) => (typeof seen[k] === 'string' ? (seen[k] as string).trim() : null);
    const [label, description, min, max] = [text('label'), text('description'), text('min'), text('max')];
    if (label === null || description === null || !min || !max) return '';
    return criterionVersion({ label, description, min: Number(min), max: Number(max) });
  } catch {
    return '';
  }
}

async function readCall(callId: string) {
  const ref = db().collection(COLLECTIONS.calls).doc(callId);
  const snap = await ref.get();
  if (!snap.exists) return null;
  const call = snap.data() as CallDoc;
  if (call.eventId !== EVENT_ID) return null;
  return { ref, call, readAt: snap.updateTime };
}

/** Firestore's FAILED_PRECONDITION: the call was written between our read and our write. */
const changedUnderUs = (err: unknown) => (err as { code?: unknown } | null)?.code === 9;

/** How many reviews of this call have been submitted. Zero means the criteria are still free to change. */
export async function submittedReviewCount(callId: string): Promise<number> {
  try {
    const snap = await db()
      .collection(COLLECTIONS.submissions)
      .where('eventId', '==', EVENT_ID)
      .where('callId', '==', callId)
      .get();
    return snap.docs.reduce((n, d) => n + ((d.data().reviewsSubmitted as number | undefined) ?? 0), 0);
  } catch (err) {
    recordError(`rubric.submittedCount:${callId}`, err);
    return 0;
  }
}

async function commit(
  found: NonNullable<Awaited<ReturnType<typeof readCall>>>,
  after: RubricCriterionDef[],
  actor: string,
  /** Refuse the write if the call changed since it was read. */
  unchangedSinceRead = false,
): Promise<void> {
  const before = found.call.rubric ?? [];
  // Renumbered on every write so `order` is always 0..n-1 and a move is a swap.
  const rubric = orderedRubric(after).map((c, i) => ({ ...c, order: i }));
  const data = { rubric, updatedBy: actor, updatedAt: FieldValue.serverTimestamp() };
  if (unchangedSinceRead && found.readAt) await found.ref.update(data, { lastUpdateTime: found.readAt });
  else await found.ref.update(data);
  await appendAudit({
    actor,
    action: 'call.rubric',
    targetPath: found.ref.path,
    targetId: found.ref.id,
    before: { criteria: before.map((c) => `${c.label} ${c.min}-${c.max}`) },
    after: { criteria: rubric.map((c) => `${c.label} ${c.min}-${c.max}`) },
  });
}

export async function saveCriterion(input: {
  callId: string;
  /** Absent to add one. */
  id?: string;
  label: string;
  description?: string;
  min: number;
  max: number;
  /** For an edit: `criterionVersion()` when the form was opened. Ignored when adding. */
  version?: string;
  actor: string;
}): Promise<RubricResult> {
  try {
    const checked = validateCriterion(input);
    if (!checked.ok) return checked;

    const found = await readCall(input.callId);
    if (!found) return { ok: false, error: 'That call does not exist.' };
    const rubric = found.call.rubric ?? [];

    if (!input.id) {
      if (rubric.length >= MAX_CRITERIA) {
        return { ok: false, error: `A call can have at most ${MAX_CRITERIA} criteria.` };
      }
      if (rubric.some((c) => c.label.toLowerCase() === checked.criterion.label.toLowerCase())) {
        return { ok: false, error: `There is already a criterion called “${checked.criterion.label}”.` };
      }
      const id = criterionId(checked.criterion.label, rubric.map((c) => c.id));
      await commit(found, [...rubric, { ...checked.criterion, id, order: rubric.length }], input.actor);
      return { ok: true, message: `Added “${checked.criterion.label}”. Reviewers see it the next time they open a submission.` };
    }

    const existing = rubric.find((c) => c.id === input.id);
    if (!existing) return { ok: false, error: 'That criterion does not exist any more.' };
    if (criterionVersion(existing) !== (input.version ?? '')) return { ok: false, error: STALE };

    const scaleChanged = existing.min !== checked.criterion.min || existing.max !== checked.criterion.max;
    if (scaleChanged && (await submittedReviewCount(input.callId)) > 0) {
      return {
        ok: false,
        error:
          `Reviews have already been scored on ${existing.min} to ${existing.max}. ` +
          'Changing the scale now would change what those scores mean. You can still rename it.',
      };
    }

    await commit(
      found,
      rubric.map((c) => (c.id === input.id ? { ...checked.criterion, id: c.id, order: c.order } : c)),
      input.actor,
      true,
    );
    return {
      ok: true,
      message: `Saved “${checked.criterion.label}”. Scores already given to it are kept.`,
      version: criterionVersion(checked.criterion),
    };
  } catch (err) {
    if (changedUnderUs(err)) return { ok: false, error: STALE };
    recordError('rubric.save', err);
    return { ok: false, error: err instanceof Error ? err.message : 'Could not save the criterion.' };
  }
}

export async function deleteCriterion(input: { callId: string; id: string; actor: string }): Promise<RubricResult> {
  try {
    const found = await readCall(input.callId);
    if (!found) return { ok: false, error: 'That call does not exist.' };
    const rubric = found.call.rubric ?? [];
    const existing = rubric.find((c) => c.id === input.id);
    if (!existing) return { ok: true, message: 'Already removed.' };

    if ((await submittedReviewCount(input.callId)) > 0) {
      return {
        ok: false,
        error: `Reviews have already been scored against “${existing.label}”, so it cannot be removed.`,
      };
    }

    await commit(found, rubric.filter((c) => c.id !== input.id), input.actor);
    return { ok: true, message: `Removed “${existing.label}”.` };
  } catch (err) {
    recordError('rubric.delete', err);
    return { ok: false, error: err instanceof Error ? err.message : 'Could not remove the criterion.' };
  }
}

export async function moveCriterion(input: {
  callId: string;
  id: string;
  direction: 'up' | 'down';
  actor: string;
}): Promise<RubricResult> {
  try {
    const found = await readCall(input.callId);
    if (!found) return { ok: false, error: 'That call does not exist.' };
    const rubric = orderedRubric(found.call.rubric ?? []);
    const i = rubric.findIndex((c) => c.id === input.id);
    const j = input.direction === 'up' ? i - 1 : i + 1;
    if (i === -1 || j < 0 || j >= rubric.length) return { ok: true, message: 'Nothing to move.' };

    [rubric[i], rubric[j]] = [rubric[j], rubric[i]];
    await commit(found, rubric.map((c, order) => ({ ...c, order })), input.actor);
    return { ok: true, message: 'Reordered.' };
  } catch (err) {
    recordError('rubric.move', err);
    return { ok: false, error: err instanceof Error ? err.message : 'Could not reorder.' };
  }
}

/** Start from the usual three. Only on a call that has none, so it never overwrites. */
export async function applyDefaultRubric(input: { callId: string; actor: string }): Promise<RubricResult> {
  try {
    const found = await readCall(input.callId);
    if (!found) return { ok: false, error: 'That call does not exist.' };
    if ((found.call.rubric ?? []).length > 0) {
      return { ok: false, error: 'This call already has criteria.' };
    }
    await commit(found, DEFAULT_RUBRIC.map((c) => ({ ...c })), input.actor);
    return { ok: true, message: 'Added Relevance, Originality and Clarity, each scored 1 to 5. Change them to suit.' };
  } catch (err) {
    recordError('rubric.default', err);
    return { ok: false, error: err instanceof Error ? err.message : 'Could not add the criteria.' };
  }
}
