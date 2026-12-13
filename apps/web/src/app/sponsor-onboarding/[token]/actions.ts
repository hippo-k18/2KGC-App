'use server';

import { redirect } from 'next/navigation';
import { SPONSOR_SELF_ONBOARDING } from '@kgc/shared';
import { SITE } from '@/lib/site';
import { readDraftForm } from '@/lib/sponsor-onboarding-core';
import {
  removeSponsorDraftLogo,
  saveSponsorDraft,
  uploadSponsorDraftLogo,
} from '@/lib/sponsor-onboarding';

/**
 * The sponsor form's writes, each taking the raw token.
 *
 * None of these takes an invite or sponsor id. Whose draft this is comes out
 * of the HMAC inside `sponsor-onboarding.ts`, on every call, so revoking the
 * link stops the writes as well as the page. The form fields read are the
 * eight in `readDraftForm`; a posted `sponsorId`, `tier` or `status` is never
 * looked at.
 */

const pageOf = (token: string) => `/sponsor-onboarding/${encodeURIComponent(token)}`;

/**
 * T551: while `SPONSOR_SELF_ONBOARDING` is off every action refuses before it
 * reads the token. The save redirects to the page, which is a 404; the logo
 * buttons say why. The store refuses again underneath.
 */
const OFF_MESSAGE = `The KGC team now fills in sponsor details. Email them to ${SITE.contactEmail}.`;

export async function saveDraftAction(formData: FormData): Promise<void> {
  const token = String(formData.get('token') ?? '');
  if (!SPONSOR_SELF_ONBOARDING) redirect(pageOf(token));
  const submit = formData.get('intent') === 'submit';

  let target: string;
  try {
    const result = await saveSponsorDraft(token, readDraftForm(formData), { submit });
    switch (result.outcome) {
      case 'saved':
        target = `${pageOf(token)}?r=${submit ? 'submitted' : 'saved'}`;
        break;
      case 'invalid': {
        // The validator's sentences, keyed by field, in the query string: the
        // page has no session to hold a flash message in.
        const e = Object.entries(result.fieldErrors)
          .map(([k, v]) => `${k}:${v}`)
          .join('|');
        target = `${pageOf(token)}?r=invalid&e=${encodeURIComponent(e)}`;
        break;
      }
      // Approved since the page opened: the page now shows it read-only.
      case 'locked':
      // A dead link redirects to the page, which 404s on its own check, so
      // the two cases look the same from outside.
      case 'closed':
      default:
        target = pageOf(token);
    }
  } catch {
    target = `${pageOf(token)}?r=error`;
  }
  redirect(target);
}

export interface LogoResult {
  ok: boolean;
  message: string;
  logoURL?: string;
}

export async function uploadLogoAction(formData: FormData): Promise<LogoResult> {
  if (!SPONSOR_SELF_ONBOARDING) return { ok: false, message: OFF_MESSAGE };
  const token = String(formData.get('token') ?? '');
  const file = formData.get('file');
  if (!(file instanceof File)) return { ok: false, message: 'Choose an image first.' };
  try {
    const result = await uploadSponsorDraftLogo(token, file);
    switch (result.outcome) {
      case 'saved':
        return { ok: true, message: 'Logo uploaded.', logoURL: result.logoURL };
      case 'rejected':
        return { ok: false, message: result.message };
      case 'locked':
        return { ok: false, message: 'This form has been approved and can no longer be changed.' };
      default:
        return { ok: false, message: 'This link has stopped working. Ask the KGC team for a new one.' };
    }
  } catch {
    return { ok: false, message: 'That logo did not upload. Try again.' };
  }
}

export async function removeLogoAction(token: string): Promise<LogoResult> {
  if (!SPONSOR_SELF_ONBOARDING) return { ok: false, message: OFF_MESSAGE };
  try {
    const result = await removeSponsorDraftLogo(token);
    if (result.outcome === 'removed') return { ok: true, message: 'Logo removed.' };
    if (result.outcome === 'locked') {
      return { ok: false, message: 'This form has been approved and can no longer be changed.' };
    }
    return { ok: false, message: 'This link has stopped working. Ask the KGC team for a new one.' };
  } catch {
    return { ok: false, message: 'That did not work. Try again.' };
  }
}
