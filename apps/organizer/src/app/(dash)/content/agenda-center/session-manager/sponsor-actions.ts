'use server';

import { revalidatePath } from 'next/cache';
import { requireOrganizer } from '@/lib/auth';
import { recordError } from '@/lib/errors';
import { ROUTES } from '@/lib/nav';
import { SponsorAdminError, setSessionSponsor } from '@/lib/sponsor-admin';
import type { FormState } from '../../../form';

/**
 * The Session Manager's sponsor picker (T523). Its own action rather than a
 * field on `saveSessionAction`, so picking a sponsor cannot collide with the
 * version check on the session form, and it writes `sponsorId` and nothing
 * else. The sponsor area links sessions from the other side through the same
 * `lib/sponsor-admin.ts`.
 */
export async function setSessionSponsorAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const actor = await requireOrganizer();
  const sessionId = String(fd.get('sessionId') ?? '').trim();
  const sponsorId = String(fd.get('sponsorId') ?? '').trim();
  try {
    const changed = await setSessionSponsor(actor, sessionId, sponsorId || null);
    revalidatePath(`${ROUTES.sessionManager}/${sessionId}`);
    revalidatePath(ROUTES.sessionManager);
    if (!changed) return { ok: true, message: 'No change.' };
    return {
      ok: true,
      message: sponsorId ? 'Saved. The app shows "Sponsored by" on this session.' : 'Saved. No sponsor on this session.',
    };
  } catch (err) {
    if (err instanceof SponsorAdminError) return { error: err.message };
    recordError('session.sponsor', err);
    return { error: err instanceof Error ? err.message : 'Could not save the sponsor.' };
  }
}
