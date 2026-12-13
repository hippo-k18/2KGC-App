'use server';

import { revalidatePath } from 'next/cache';
import { appendAudit } from '@/lib/audit';
import { requireOrganizer } from '@/lib/auth';
import { getSponsor } from '@/lib/data';
import { recordError } from '@/lib/errors';
import { createShareLink, deleteShareLink } from '@/lib/sponsor-report';
import { runSponsorRollup } from '@/lib/sponsor-stats';
import { COLLECTIONS } from '@kgc/shared';
import type { FormState } from '../../../form';

/**
 * The sponsor report's buttons (T566): refresh the numbers now, and make or
 * stop the shareable link. Gated by `requireOrganizer()`, which admits the
 * `sponsorManager` role on this screen.
 */

const ROUTE = '/content/sponsor-center/sponsor-manager';

export async function refreshSponsorStatsAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await requireOrganizer();
  const sponsorId = String(formData.get('sponsorId') ?? '');
  try {
    const run = await runSponsorRollup({ now: new Date() });
    if (run.busy) return { error: 'The numbers are being added up right now. Try again in a minute.' };
    await appendAudit({
      actor,
      action: 'sponsorReport.refresh',
      targetPath: `${COLLECTIONS.sponsors}/${sponsorId}`,
      targetId: sponsorId,
      before: {},
      after: { days: run.days, sponsorsWritten: run.sponsorsWritten },
    });
    revalidatePath(ROUTE);
    return { ok: true, message: 'Numbers updated.' };
  } catch (err) {
    recordError('sponsorReport.refresh', err);
    return { error: 'Could not update the numbers. The error log has the details.' };
  }
}

export async function shareReportAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await requireOrganizer();
  const sponsorId = String(formData.get('sponsorId') ?? '');
  const sponsor = await getSponsor(sponsorId);
  if (!sponsor) return { error: 'That sponsor is no longer on the list.' };
  try {
    if (formData.get('turn') === 'off') {
      await deleteShareLink(actor, sponsorId, sponsor.name);
      revalidatePath(ROUTE);
      return { ok: true, message: 'Link turned off. Anybody holding it now sees nothing.' };
    }
    await createShareLink(actor, sponsorId, sponsor.name);
    revalidatePath(ROUTE);
    return { ok: true, message: 'Link created.' };
  } catch (err) {
    recordError('sponsorReport.share', err);
    return { error: 'Could not change the link. Try again.' };
  }
}
