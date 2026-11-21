'use server';

import { revalidatePath } from 'next/cache';
import { requireCfpAccess } from '@/lib/auth';
import { recordError } from '@/lib/errors';
import { cleanSpeakerEmail, sendSpeakerEmail, speakerRecipients } from '@/lib/speaker-email';
import { isDocId } from '@/lib/team-core';
import type { FormState } from '../../../form';
import { CFA_BASE } from '../routes';

/**
 * "Email all speakers in this track" (T446): a preview, then the send.
 *
 * Both read the person's scope from their member document and work out the
 * recipients on the server. A track owner names a track; if it is not one of
 * theirs, nothing is read and nothing is sent.
 */

export interface SpeakerEmailState extends FormState {
  /** Set by the preview, and posted back by the confirm step. */
  preview?: { count: number; names: string[]; subject: string; text: string; key: string; callId: string };
  sent?: boolean;
}

function fields(formData: FormData) {
  return {
    callId: String(formData.get('callId') ?? ''),
    key: String(formData.get('scopeKey') ?? ''),
    subject: String(formData.get('subject') ?? ''),
    text: String(formData.get('text') ?? ''),
  };
}

export async function previewSpeakerEmailAction(
  _prev: SpeakerEmailState,
  formData: FormData,
): Promise<SpeakerEmailState> {
  const { scope } = await requireCfpAccess();
  const f = fields(formData);
  if (!isDocId(f.callId)) return { error: 'No call was named.' };
  const words = cleanSpeakerEmail(f.subject, f.text);
  if ('error' in words) return { error: words.error };
  try {
    const list = await speakerRecipients(f.callId, scope, f.key);
    if (!list.ok) return { error: list.error };
    if (list.recipients.length === 0) return { error: 'There are no accepted speakers in that track yet.' };
    return {
      preview: {
        count: list.recipients.length,
        names: list.recipients.map((r) => r.name || r.email),
        subject: words.subject,
        text: words.text,
        key: f.key,
        callId: f.callId,
      },
    };
  } catch (err) {
    recordError('cfp.speakerEmailPreview', err);
    return { error: 'Could not work out who it goes to. Nothing was sent.' };
  }
}

export async function sendSpeakerEmailAction(
  prev: SpeakerEmailState,
  formData: FormData,
): Promise<SpeakerEmailState> {
  const { access, scope } = await requireCfpAccess();
  const f = fields(formData);
  if (!isDocId(f.callId)) return { error: 'No call was named.' };
  if (formData.get('confirm') !== 'on') {
    return { ...prev, error: 'Tick the box to confirm, then press Send.' };
  }
  const expected = Number(formData.get('expected') ?? NaN);
  if (!Number.isInteger(expected) || expected < 1) return { error: 'Look at the preview again before sending.' };
  try {
    const r = await sendSpeakerEmail({
      callId: f.callId,
      key: f.key,
      subject: f.subject,
      text: f.text,
      actor: access.email,
      scope,
      expected,
    });
    revalidatePath(`${CFA_BASE}/speakers`);
    return r.ok ? { ok: true, sent: true, message: r.message } : { error: r.error };
  } catch (err) {
    recordError('cfp.speakerEmail', err);
    return { error: 'Could not send. Check the Email Log before sending again; pressing Send again never repeats a message that went.' };
  }
}
