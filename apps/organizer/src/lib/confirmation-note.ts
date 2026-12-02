import 'server-only';

import { FieldValue } from 'firebase-admin/firestore';
import { COLLECTIONS, publicSiteOrigin } from '@kgc/shared';
import {
  CONFIRMATION_NOTE_DOC,
  cleanLine,
  cleanMessage,
  readConfirmationNoteDoc,
  usableNote,
  type ConfirmationNoteSettings,
} from '@kgc/scripts/src/lib/confirmation-note';
import { purchaseConfirmationMessage, sendPurchaseConfirmation, type EmailMessage, type SendOutcome } from '@kgc/scripts/src/lib/email';
import { db } from './firestore';

/**
 * The organizer's message and button on the ticket confirmation (T474),
 * edited on Tickets › Ticket Setup › 1.3 Confirmation Emails.
 *
 * Written here with the Admin SDK, like every other `settings/*` document, so
 * `firestore.rules` (no client may write settings, or read this key) stays as
 * it is. The rules and the rendering are in `@kgc/scripts/src/lib/confirmation-note.ts`.
 */

function ref() {
  return db().collection(COLLECTIONS.settings).doc(CONFIRMATION_NOTE_DOC);
}

const ms = (t: unknown): number | undefined => {
  const v = t as { toMillis?: () => number } | undefined;
  return typeof v?.toMillis === 'function' ? v.toMillis() : undefined;
};

export interface ConfirmationNoteView extends ConfirmationNoteSettings {
  updatedAtMs?: number;
  updatedBy?: string;
}

export async function readConfirmationNote(): Promise<ConfirmationNoteView> {
  const d = (await ref().get()).data();
  return {
    ...readConfirmationNoteDoc(d),
    updatedAtMs: ms(d?.updatedAt),
    updatedBy: typeof d?.updatedBy === 'string' ? d.updatedBy : undefined,
  };
}

/** The form's values as they are stored: cleaned, every field named so a cleared one is cleared. */
export function normaliseNote(input: ConfirmationNoteSettings): ConfirmationNoteSettings {
  return {
    enabled: input.enabled,
    message: cleanMessage(input.message),
    buttonLabel: cleanLine(input.buttonLabel),
    buttonUrl: input.buttonUrl.trim(),
  };
}

export async function saveConfirmationNote(
  input: ConfirmationNoteSettings,
  actor: string,
): Promise<{ before: ConfirmationNoteView; after: ConfirmationNoteSettings }> {
  const before = await readConfirmationNote();
  const after = normaliseNote(input);
  await ref().set({ ...after, updatedAt: FieldValue.serverTimestamp(), updatedBy: actor }, { merge: true });
  return { before, after };
}

/** Sample order details for the preview and the test. The real email fills in the buyer's own. */
function sample(to: string) {
  return {
    to,
    name: 'Sample Attendee',
    ticketType: 'Main Conference',
    amountCents: 79900,
    currency: 'usd',
    orderUrl: `${publicSiteOrigin()}/order/SAMPLE-TOKEN`,
  };
}

/** The whole ticket confirmation with this note, on sample details, built and not sent. */
export function previewConfirmation(note: ConfirmationNoteSettings): EmailMessage {
  return purchaseConfirmationMessage(sample('sample@example.com'), null, usableNote(normaliseNote(note)));
}

/** Send me a test: the words on the form, saved or not, on sample details, to whoever pressed it. */
export async function sendConfirmationNoteTest(to: string, note: ConfirmationNoteSettings): Promise<SendOutcome> {
  return sendPurchaseConfirmation(db(), {
    ...sample(to),
    claimCode: '',
    referralCode: null,
    note: usableNote(normaliseNote(note)),
    test: true,
    actor: to,
  });
}
