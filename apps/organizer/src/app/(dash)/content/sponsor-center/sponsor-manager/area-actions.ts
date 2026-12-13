'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { COLLECTIONS, SPONSOR_SELF_ONBOARDING, selfOnboardingRefusal } from '@kgc/shared';
import { requireOrganizer } from '@/lib/auth';
import { getSponsor } from '@/lib/data';
import { db } from '@/lib/firestore';
import { recordError } from '@/lib/errors';
import { sponsorTiers } from '@/lib/event';
import {
  SponsorAdminError,
  approveInvite,
  createSponsorInvite,
  emailInvite,
  newInviteLink,
  postSponsorMessage,
  revokeInvite,
  setSponsorArchived,
  setSponsorSessions,
} from '@/lib/sponsor-admin';
import type { FormState } from '../../../form';
import { sponsorSlug } from './sponsor-fields';

/**
 * The sponsor area's buttons (T523): archive, sessions, sponsor messages and
 * the onboarding links. Each is a thin wrapper over `lib/sponsor-admin.ts`,
 * which does the write and the audit row.
 *
 * `requireOrganizer()` is the role check. For a sponsor manager it admits an
 * action only when a Sponsor Center screen imports it, which these are, and
 * nothing else in the dashboard does.
 */

const ROUTE = '/content/sponsor-center/sponsor-manager';

export interface LinkState extends FormState {
  /** A freshly minted link to show once, with a Copy button. */
  link?: string;
}

function failure(where: string, err: unknown): FormState {
  if (err instanceof SponsorAdminError) return { error: err.message };
  recordError(where, err);
  return { error: err instanceof Error ? err.message : 'That did not work. Try again.' };
}

const str = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();

/**
 * T551: the onboarding actions refuse while `SPONSOR_SELF_ONBOARDING` is off,
 * before reading anything, so a page left open from before the switch gets a
 * plain sentence rather than a half-done invite. `lib/sponsor-admin.ts` refuses
 * again underneath.
 */
function onboardingOff(): FormState | null {
  const refusal = selfOnboardingRefusal(SPONSOR_SELF_ONBOARDING);
  return refusal ? { error: refusal } : null;
}

export async function archiveSponsorAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const actor = await requireOrganizer();
  const id = str(fd, 'id');
  const archive = str(fd, 'archive') === '1';
  try {
    await setSponsorArchived(actor, id, archive);
    revalidatePath(ROUTE);
    return {
      ok: true,
      message: archive
        ? 'Archived. They are off the app and the website. Their leads and logo are kept.'
        : 'Restored. They are back on the app and the website.',
    };
  } catch (err) {
    return failure('sponsor.archive', err);
  }
}

export async function saveSponsorSessionsAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const actor = await requireOrganizer();
  const id = str(fd, 'id');
  const ids = fd.getAll('sessionIds').map(String).filter(Boolean);
  try {
    const { added, removed } = await setSponsorSessions(actor, id, ids);
    revalidatePath(ROUTE);
    if (!added.length && !removed.length) return { ok: true, message: 'No change.' };
    return {
      ok: true,
      message: `Saved. ${ids.length} ${ids.length === 1 ? 'session shows' : 'sessions show'} "Sponsored by" in the app.`,
    };
  } catch (err) {
    return failure('sponsor.sessions', err);
  }
}

export async function postSponsorMessageAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const actor = await requireOrganizer();
  try {
    await postSponsorMessage(actor, str(fd, 'id'), str(fd, 'title'), str(fd, 'body'));
    revalidatePath(ROUTE);
    return {
      ok: true,
      message: 'Posted. People with the app open see it as a banner, and it is in the announcements list.',
    };
  } catch (err) {
    return failure('sponsor.message', err);
  }
}

/**
 * "Invite sponsor". For an existing sponsor `id` is set; for a new company the
 * id is the slug of the name, refused if it is already a sponsor.
 */
export async function inviteSponsorAction(_prev: LinkState, fd: FormData): Promise<LinkState> {
  const actor = await requireOrganizer();
  const off = onboardingOff();
  if (off) return off;
  const existingId = str(fd, 'id');
  let companyName = str(fd, 'companyName');
  let tier = str(fd, 'tier');
  try {
    let sponsorId = existingId;
    if (existingId) {
      const s = await getSponsor(existingId);
      if (!s) return { error: 'That sponsor is no longer on the list.' };
      companyName = s.name;
      tier = s.tier;
    } else {
      if (companyName.length < 2) return { error: 'Enter the company name.', fieldErrors: { companyName: 'Enter the company name.' } };
      if (!(await sponsorTiers()).some((t) => t.id === tier)) {
        return { error: 'Choose a tier.', fieldErrors: { tier: 'Choose the tier they bought.' } };
      }
      sponsorId = sponsorSlug(companyName);
      if (!sponsorId) return { error: 'That name has no letters or numbers.' };
      const clash = await db().collection(COLLECTIONS.sponsors).doc(sponsorId).get();
      if (clash.exists) {
        return {
          error: `${String(clash.get('name'))} is already a sponsor. Open them and press "Invite to update details" instead.`,
        };
      }
    }
    const { link } = await createSponsorInvite(actor, { sponsorId, companyName, tier });
    revalidatePath(ROUTE);
    return { ok: true, message: `Link made for ${companyName}. It works for 30 days. Nothing was emailed.`, link };
  } catch (err) {
    return failure('sponsorInvite.create', err);
  }
}

export async function newInviteLinkAction(_prev: LinkState, fd: FormData): Promise<LinkState> {
  const actor = await requireOrganizer();
  const off = onboardingOff();
  if (off) return off;
  try {
    const { link } = await newInviteLink(actor, str(fd, 'inviteId'));
    revalidatePath(ROUTE);
    return { ok: true, message: 'New link made. Older links for this form have stopped.', link };
  } catch (err) {
    return failure('sponsorInvite.newLink', err);
  }
}

export async function emailInviteAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const actor = await requireOrganizer();
  const off = onboardingOff();
  if (off) return off;
  try {
    const { sent, detail } = await emailInvite(actor, str(fd, 'inviteId'), str(fd, 'to'), str(fd, 'contactName') || undefined);
    revalidatePath(ROUTE);
    return sent ? { ok: true, message: detail } : { error: detail };
  } catch (err) {
    return failure('sponsorInvite.send', err);
  }
}

export async function revokeInviteAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const actor = await requireOrganizer();
  const off = onboardingOff();
  if (off) return off;
  try {
    await revokeInvite(actor, str(fd, 'inviteId'));
    revalidatePath(ROUTE);
    return { ok: true, message: 'Link stopped. The sponsor can no longer open the form.' };
  } catch (err) {
    return failure('sponsorInvite.revoke', err);
  }
}

export async function approveInviteAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const actor = await requireOrganizer();
  const off = onboardingOff();
  if (off) return off;
  let approved: { sponsorId: string; created: boolean };
  try {
    approved = await approveInvite(actor, str(fd, 'inviteId'));
  } catch (err) {
    return failure('sponsorInvite.approve', err);
  }
  revalidatePath(ROUTE);
  // To the sponsor's own page, where a confirmation stays on screen. Approving
  // a new company from `?invite=1` takes its row off that list, and a message
  // in the row would vanish with it (T525). Outside the try: redirect throws.
  redirect(`${ROUTE}?edit=${encodeURIComponent(approved.sponsorId)}&approved=${approved.created ? 'new' : '1'}`);
}
