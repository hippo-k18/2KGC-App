'use server';

import { revalidatePath } from 'next/cache';
import { requireCfpAccess } from '@/lib/auth';
import { recordError } from '@/lib/errors';
import { previewSpeakerEmail, sendSpeakerEmail } from '@/lib/speaker-email';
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
  /** Set by the preview, and posted back by the confirm step with its digest. */
  preview?: {
    count: number;
    names: string[];
    subject: string;
    text: string;
    key: string;
    callId: string;
    digest: string;
  };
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
  const { access, scope } = await requireCfpAccess();
  const f = fields(formData);
  if (!isDocId(f.callId)) return { error: 'No call was named.' };
  try {
    const p = await previewSpeakerEmail({ ...f, actor: access.email, scope });
    if (!p.ok) return { error: p.error };
    return {
      preview: {
        count: p.recipients.length,
        names: p.recipients.map((r) => r.name || r.email),
        subject: p.subject,
        text: p.text,
        key: f.key,
        callId: f.callId,
        digest: p.digest,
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
  try {
    const r = await sendSpeakerEmail({
      ...f,
      actor: access.email,
      scope,
      digest: String(formData.get('digest') ?? ''),
    });
    revalidatePath(`${CFA_BASE}/speakers`);
    return r.ok ? { ok: true, sent: true, message: r.message } : { ...prev, ok: false, error: r.error };
  } catch (err) {
    recordError('cfp.speakerEmail', err);
    return { error: 'Could not send. Check the Email Log before sending again; pressing Send again never repeats a message that went.' };
  }
}
