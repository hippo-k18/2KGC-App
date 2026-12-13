'use server';

import { revalidatePath } from 'next/cache';
import { requireOrganizer } from '@/lib/auth';
import { recordError } from '@/lib/errors';
import { readGamification, runRecompute, saveGamification } from '@/lib/gamification';
import { RESET_PHRASE, parseGamificationForm } from '@/lib/gamification-core';
import { ROUTES } from '@/lib/nav';
import type { FormState } from '../../form';

/**
 * Engagement › Gamification (T555). Saving recomputes straight away, so the
 * leaderboard below the form follows the new values without waiting for the
 * ten-minute timer.
 */

function summary(r: { enabled: boolean; people: number; ranked: number; listed: number }): string {
  if (!r.enabled) return 'Gamification is off, so the leaderboard is empty in the app.';
  return `${r.people} ${r.people === 1 ? 'person has' : 'people have'} points, ${r.listed} on the public leaderboard.`;
}

export async function saveGamificationAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await requireOrganizer();
  try {
    const { values: prev } = await readGamification();
    const parsed = parseGamificationForm(formData, prev);
    if (!parsed.ok) return { error: parsed.error, fieldErrors: parsed.fieldErrors };
    await saveGamification(parsed.values, actor);
    const result = await runRecompute(null);
    revalidatePath(ROUTES.gamification);
    return { ok: true, message: `Saved. ${summary(result)}` };
  } catch (err) {
    recordError('gamification.save', err);
    return { error: 'Could not save. Try again.' };
  }
}

export async function recomputeAction(_prev: FormState, _formData: FormData): Promise<FormState> {
  const actor = await requireOrganizer();
  try {
    const result = await runRecompute(actor);
    revalidatePath(ROUTES.gamification);
    return { ok: true, message: `Recomputed. ${summary(result)}` };
  } catch (err) {
    recordError('gamification.recompute', err);
    return { error: 'The recompute failed. See the error log.' };
  }
}

/**
 * Reset: actions before now stop counting. Nothing is deleted; the recompute
 * after it drops every score to what was done since.
 */
export async function resetScoresAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await requireOrganizer();
  if (String(formData.get('confirm') ?? '').trim().toLowerCase() !== RESET_PHRASE) {
    return { error: `Type "${RESET_PHRASE}" to confirm.` };
  }
  try {
    const { values } = await readGamification();
    await saveGamification({ ...values, resetAtMs: Date.now() }, actor, 'gamification.reset');
    const result = await runRecompute(null);
    revalidatePath(ROUTES.gamification);
    return { ok: true, message: `Scores reset. ${summary(result)}` };
  } catch (err) {
    recordError('gamification.reset', err);
    return { error: 'Could not reset. Try again.' };
  }
}
