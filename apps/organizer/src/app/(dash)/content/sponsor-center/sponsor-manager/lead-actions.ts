'use server';

import { revalidatePath } from 'next/cache';
import { requireOrganizer } from '@/lib/auth';
import { recordError } from '@/lib/errors';
import { SponsorAdminError } from '@/lib/sponsor-admin';
import { saveLeadSettings } from '@/lib/sponsor-leads';
import { readLeadSettingsForm } from '@/lib/sponsor-leads-core';
import type { FormState } from '../../../form';

/**
 * Lead retrieval's one write (T563): the sponsor's qualifier questions and
 * suggested tags. `requireOrganizer()` admits a sponsor manager because only
 * the Sponsor Manager screen imports this (`canRunAction` in `team-core.ts`).
 */

const ROUTE = '/content/sponsor-center/sponsor-manager';

export async function saveLeadSettingsAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const actor = await requireOrganizer();
  const id = String(fd.get('id') ?? '').trim();
  const input = readLeadSettingsForm((k) => {
    const v = fd.get(k);
    return v === null ? null : String(v);
  });
  if (Object.keys(input.fieldErrors).length) {
    return { error: 'Some questions need attention.', fieldErrors: input.fieldErrors };
  }
  try {
    const { changed, settings } = await saveLeadSettings(actor, id, input);
    revalidatePath(ROUTE);
    if (!changed) return { ok: true, message: 'No change.' };
    const n = settings.qualifiers.length;
    return {
      ok: true,
      message: n
        ? `Saved. Staff see ${n} ${n === 1 ? 'question' : 'questions'} on each lead they scan.`
        : 'Saved. Staff are asked no questions when they scan.',
    };
  } catch (err) {
    if (err instanceof SponsorAdminError) return { error: err.message };
    recordError('sponsor.leadSettings', err);
    return { error: err instanceof Error ? err.message : 'That did not work. Try again.' };
  }
}
