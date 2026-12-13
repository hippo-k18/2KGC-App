'use server';

import { revalidatePath } from 'next/cache';
import { COLLECTIONS, SETTINGS_KEYS } from '@kgc/shared';
import { offerWaitlistSeat, removeFromWaitlist } from '@kgc/scripts/src/lib/waitlist';
import { sendOutcomeMessage } from '@kgc/scripts/src/lib/email';
import { requireOrganizer } from '@/lib/auth';
import { appendAudit } from '@/lib/audit';
import { recordError } from '@/lib/errors';
import { db } from '@/lib/firestore';
import { readSettings, saveSettings } from '@/lib/settings';

const PATH = '/tickets/ticket-setup/1-7-registration-settings';

export interface PolicyState {
  ok?: boolean;
  message?: string;
  error?: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Transfers and the waitlist: on or off, the deadline, how long an offer holds. */
export async function savePolicyAction(_prev: PolicyState, form: FormData): Promise<PolicyState> {
  const actor = await requireOrganizer();
  const transferDeadline = String(form.get('transferDeadline') ?? '').trim();
  if (transferDeadline && !DAY.test(transferDeadline)) return { error: 'Enter the deadline as a date, or leave it blank.' };
  const hours = Number(String(form.get('waitlistOfferHours') ?? '').trim());
  if (!Number.isInteger(hours) || hours < 1 || hours > 336) {
    return { error: 'Hold an offered seat for between 1 and 336 hours.' };
  }
  const result = await saveSettings(
    SETTINGS_KEYS.registrationPolicy,
    {
      transfersEnabled: form.get('transfersEnabled') === 'on',
      transferDeadline,
      waitlistEnabled: form.get('waitlistEnabled') === 'on',
      waitlistOfferHours: hours,
    },
    actor,
  );
  if (!result.ok) return { error: result.error };
  revalidatePath(PATH);
  return { ok: true, message: 'Saved. The website uses these from now on.' };
}

export interface WaitlistActionState {
  ok?: boolean;
  message?: string;
  error?: string;
}

const OFFER_REFUSALS: Record<string, string> = {
  'not-found': 'That person is no longer on the waitlist.',
  bought: 'They have already bought this ticket.',
  removed: 'They were taken off the waitlist.',
  'live-offer': 'A seat is already being held for them.',
  'no-seat':
    'No seat is free on this ticket. Raise its capacity in 1.1 Create & Edit Tickets, or cancel a ticket, then offer again.',
  'no-tier': 'That ticket no longer exists.',
};

/** Hold a seat for one person and email them the link. */
export async function offerSeatAction(_prev: WaitlistActionState, form: FormData): Promise<WaitlistActionState> {
  const actor = await requireOrganizer();
  const id = String(form.get('id') ?? '');
  const policy = await readSettings('registrationPolicy');
  try {
    const result = await offerWaitlistSeat(db(), { id, hours: policy.waitlistOfferHours, actor });
    if (!result.ok) return { error: OFFER_REFUSALS[result.reason] ?? 'Could not offer a seat.' };
    await appendAudit({
      actor,
      action: 'waitlist.offer',
      targetPath: `${COLLECTIONS.waitlist}/${id}`,
      targetId: id,
      subject: result.entry.name || result.entry.email,
      before: {},
      after: { tier: result.entry.tierName, expiresAt: new Date(result.expiresAtMs).toISOString(), mail: result.mail },
    });
    revalidatePath(PATH);
    return {
      ok: true,
      message: sendOutcomeMessage({
        outcome: result.mail,
        to: result.entry.email,
        sent: `Seat held for ${result.entry.name || result.entry.email} for ${policy.waitlistOfferHours} hours. The link went to ${result.entry.email}.`,
        fallback: 'The seat is held anyway. Remove them to release it, or tell them by hand.',
      }),
    };
  } catch (err) {
    recordError('waitlist.offer', err);
    return { error: 'Could not offer a seat. Try again in a minute.' };
  }
}

/** Take one person off the waitlist, releasing any seat held for them. */
export async function removeWaitlistAction(form: FormData): Promise<void> {
  const actor = await requireOrganizer();
  const id = String(form.get('id') ?? '');
  try {
    if (await removeFromWaitlist(db(), id)) {
      await appendAudit({
        actor,
        action: 'waitlist.remove',
        targetPath: `${COLLECTIONS.waitlist}/${id}`,
        targetId: id,
        before: {},
        after: { status: 'removed' },
      });
    }
  } catch (err) {
    recordError('waitlist.remove', err);
  }
  revalidatePath(PATH);
}
