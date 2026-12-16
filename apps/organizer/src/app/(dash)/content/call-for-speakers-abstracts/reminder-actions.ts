'use server';

import { revalidatePath } from 'next/cache';
import { reauthenticate, requireCfpAdmin } from '@/lib/auth';
import { previewDraftReminder, sendDraftReminder } from '@/lib/cfp-reminder';
import { recordError } from '@/lib/errors';
import { isDocId } from '@/lib/team-core';
import type { FormState } from '../../form';
import { CFA_BASE } from './routes';

/**
 * The reminder to finish a draft (T599): a preview, then the send. Whole-call
 * work, so the program chair and organizers only (`requireCfpAdmin`), and the
 * send asks for a fresh emailed code like every other mass send here.
 */

export interface DraftReminderState extends FormState {
  preview?: {
    callId: string;
    date: string;
    label: string;
    names: string[];
    owed: number;
    already: number;
    subject: string;
    text: string;
    digest: string;
  };
  sent?: boolean;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function fields(fd: FormData) {
  return { callId: String(fd.get('callId') ?? ''), date: String(fd.get('date') ?? '') };
}

export async function previewDraftReminderAction(_prev: DraftReminderState, fd: FormData): Promise<DraftReminderState> {
  const actor = await requireCfpAdmin();
  const f = fields(fd);
  if (!isDocId(f.callId) || !DATE.test(f.date)) return { error: 'No reminder was named.' };
  try {
    const p = await previewDraftReminder({ ...f, actor });
    if (!p.ok) return { error: p.error };
    const owed = p.recipients.filter((r) => !r.already);
    return {
      preview: {
        callId: f.callId,
        date: p.date,
        label: p.label,
        names: owed.map((r) => (r.name ? `${r.name} <${r.email}>` : r.email)),
        owed: owed.length,
        already: p.recipients.length - owed.length,
        subject: p.sample.subject,
        text: p.sample.text,
        digest: p.digest,
      },
    };
  } catch (err) {
    recordError('cfp.draftReminderPreview', err);
    return { error: 'Could not work out who it goes to. Nothing was sent.' };
  }
}

export async function sendDraftReminderAction(prev: DraftReminderState, fd: FormData): Promise<DraftReminderState> {
  const actor = await requireCfpAdmin();
  const f = fields(fd);
  if (!isDocId(f.callId) || !DATE.test(f.date)) return { error: 'No reminder was named.' };
  if (fd.get('confirm') !== 'on') return { ...prev, error: 'Tick the box to confirm, then press Send.' };
  if (!(await reauthenticate(String(fd.get('passphrase') ?? '')))) {
    return { ...prev, error: 'That confirmation code is not right, or it has expired. Nothing has been sent.' };
  }
  try {
    const r = await sendDraftReminder({ ...f, actor, digest: String(fd.get('digest') ?? '') });
    revalidatePath(CFA_BASE);
    return r.ok ? { ok: true, sent: true, message: r.message } : { ...prev, ok: false, error: r.error };
  } catch (err) {
    recordError('cfp.draftReminder', err);
    return {
      error: 'The send stopped part way. Check the Email Log. Pressing Send again never repeats a reminder that went.',
    };
  }
}
