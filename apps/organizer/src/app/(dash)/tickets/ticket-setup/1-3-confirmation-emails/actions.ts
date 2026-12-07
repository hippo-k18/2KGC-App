'use server';

import { revalidatePath } from 'next/cache';
import { COLLECTIONS } from '@kgc/shared';
import { CONFIRMATION_NOTE_DOC, checkConfirmationNote, usableNote } from '@kgc/scripts/src/lib/confirmation-note';
import { requireOrganizer } from '@/lib/auth';
import { appendAudit, diff } from '@/lib/audit';
import {
  ALL_WORDING_KEYS,
  CONFIRMATION_WORDING_DOC,
  buttonProblems,
  checkConfirmationWording,
  hasWording,
  usableWording,
  type ConfirmationWording,
} from '@kgc/scripts/src/lib/confirmation-wording';
import {
  saveConfirmationNote,
  saveConfirmationWording,
  sendConfirmationNoteTest,
  sendConfirmationWordingTest,
} from '@/lib/confirmation-note';
import { recordError } from '@/lib/errors';

/**
 * The message and button on the ticket confirmation (T474).
 *
 * `requireOrganizer()` decides from this screen's path, so whoever can open
 * Tickets › Ticket Setup (owners and Finance) can change it, as with the
 * ticket types on 1.1. Every change and every test is audited.
 * One form, two buttons, as on 1.6: Save, and Send me a test, which sends the
 * words on the form (saved or not) to the person who pressed it.
 */

const PATH = '/tickets/ticket-setup/1-3-confirmation-emails';
const TARGET = {
  targetPath: `${COLLECTIONS.settings}/${CONFIRMATION_NOTE_DOC}`,
  targetId: CONFIRMATION_NOTE_DOC,
  subject: 'Ticket confirmation message',
};

export interface NoteFormState {
  ok?: boolean;
  message?: string;
  error?: string;
  problems?: string[];
  /** Per-field messages shown under the field (the T534 button). */
  fieldErrors?: Record<string, string>;
}

function read(formData: FormData) {
  return {
    enabled: formData.get('enabled') === 'on',
    message: String(formData.get('message') ?? ''),
    buttonLabel: String(formData.get('buttonLabel') ?? ''),
    buttonUrl: String(formData.get('buttonUrl') ?? ''),
  };
}

export async function noteFormAction(_prev: NoteFormState, formData: FormData): Promise<NoteFormState> {
  const actor = await requireOrganizer();
  const input = read(formData);

  if (formData.get('intent') === 'test') {
    const problems = checkConfirmationNote({ ...input, enabled: false });
    if (problems.length) return { error: 'Nothing was sent. Fix these first:', problems };
    if (!usableNote(input)) return { error: 'Add a message or a button first, then send the test.' };
    if (!actor.includes('@')) return { error: 'Your sign-in has no email address, so there is nowhere to send a test.' };
    const outcome = await sendConfirmationNoteTest(actor, input);
    await appendAudit({ actor, action: 'confirmationNote.test', ...TARGET, before: {}, after: { to: actor, outcome } });
    if (outcome === 'sent') return { ok: true, message: `Test sent to ${actor}. The subject starts with [Test]. Nothing was saved.` };
    if (outcome === 'skipped') return { error: 'Email is not switched on for the dashboard, so the test was not sent. It is in the Email Log.' };
    return { error: 'The test was not sent. The Email Log says why.' };
  }

  const problems = checkConfirmationNote(input);
  if (problems.length) return { error: 'Nothing was saved. Fix these first:', problems };

  let result: Awaited<ReturnType<typeof saveConfirmationNote>>;
  try {
    result = await saveConfirmationNote(input, actor);
  } catch (err) {
    recordError('confirmation-note.save', err);
    return { error: 'Could not save. Try again in a minute.' };
  }
  const { before, after } = result;
  const d = diff(
    { enabled: before.enabled, message: before.message, buttonLabel: before.buttonLabel, buttonUrl: before.buttonUrl },
    { ...after },
  );
  if (d.changed.length) {
    await appendAudit({ actor, action: 'confirmationNote.settings', ...TARGET, before: d.before, after: d.after });
  }
  revalidatePath(PATH);
  return {
    ok: true,
    message: after.enabled
      ? 'Saved. Ticket confirmations sent from now on include it.'
      : 'Saved. It is off, so ticket confirmations go out without it.',
  };
}

/**
 * The wording of the ticket confirmation (T515): subject, heading, intro and
 * sign-off. Same permissions, form shape and audit as the note above. A blank
 * field means the built-in text.
 */
const WORDING_TARGET = {
  targetPath: `${COLLECTIONS.settings}/${CONFIRMATION_WORDING_DOC}`,
  targetId: CONFIRMATION_WORDING_DOC,
  subject: 'Ticket confirmation wording',
};

function readWording(formData: FormData): ConfirmationWording {
  return {
    subject: String(formData.get('subject') ?? ''),
    heading: String(formData.get('heading') ?? ''),
    intro: String(formData.get('intro') ?? ''),
    signOff: String(formData.get('signOff') ?? ''),
    buttonText: String(formData.get('buttonText') ?? ''),
    buttonUrl: String(formData.get('buttonUrl') ?? ''),
  };
}

export async function wordingFormAction(_prev: NoteFormState, formData: FormData): Promise<NoteFormState> {
  const actor = await requireOrganizer();
  const input = readWording(formData);
  const problems = checkConfirmationWording(input);
  const fieldErrors = buttonProblems(input);

  if (formData.get('intent') === 'test') {
    if (problems.length) return { error: 'Nothing was sent. Fix these first:', problems, fieldErrors };
    if (!actor.includes('@')) return { error: 'Your sign-in has no email address, so there is nowhere to send a test.' };
    const outcome = await sendConfirmationWordingTest(actor, input);
    await appendAudit({ actor, action: 'confirmationWording.test', ...WORDING_TARGET, before: {}, after: { to: actor, outcome } });
    if (outcome === 'sent') return { ok: true, message: `Test sent to ${actor}. The subject starts with [Test]. Nothing was saved.` };
    if (outcome === 'skipped') return { error: 'Email is not switched on for the dashboard, so the test was not sent. It is in the Email Log.' };
    return { error: 'The test was not sent. The Email Log says why.' };
  }

  if (problems.length) return { error: 'Nothing was saved. Fix these first:', problems, fieldErrors };

  let result: Awaited<ReturnType<typeof saveConfirmationWording>>;
  try {
    result = await saveConfirmationWording(input, actor);
  } catch (err) {
    recordError('confirmation-wording.save', err);
    return { error: 'Could not save. Try again in a minute.' };
  }
  const { before, after } = result;
  const pick = (w: ConfirmationWording) => Object.fromEntries(ALL_WORDING_KEYS.map((f) => [f, w[f]]));
  const d = diff(pick(before), pick(after));
  if (d.changed.length) {
    await appendAudit({ actor, action: 'confirmationWording.settings', ...WORDING_TARGET, before: d.before, after: d.after });
  }
  revalidatePath(PATH);
  return {
    ok: true,
    message: hasWording(usableWording(after))
      ? 'Saved. Ticket confirmations sent from now on use this wording.'
      : 'Saved. Every field is blank, so ticket confirmations use the built-in wording.',
  };
}
