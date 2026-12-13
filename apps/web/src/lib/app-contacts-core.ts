import {
  COLLECTIONS,
  EVENT,
  EVENT_ID,
  SUBCOLLECTIONS,
  TIME_ZONE,
  contactsCsv,
  contactsVCard,
  type ConnectionDoc,
  type ConnectionNoteDoc,
  type ContactRow,
} from '@kgc/shared';
import type { ContactsExportInput, EmailAttachment, SendOutcome } from '@kgc/scripts/src/lib/email';
import { HOUR_MS, takeAllowance } from '@kgc/scripts/src/lib/rate-limit';
import type { Firestore } from 'firebase-admin/firestore';

import { appCaller, displayNameOf, fail, ok, uidLimiterId, type AppDeps, type AppResult } from './app-auth-core';
import { exportMessage } from './app-leads-core';

/**
 * `POST /api/app/contacts/export` (T563): a person's My Contacts, mailed to
 * the address they are signed in with, as a spreadsheet, a vCard file or both.
 *
 * What goes in is exactly what the app shows on My Contacts: accepted
 * connections at this event, each as the card the OTHER person shared, with
 * the caller's own private note. The other person's note about the caller is
 * never read.
 *
 * ── The query ─────────────────────────────────────────────────────────────
 *
 * `users array-contains uid` alone, with status and event filtered here. That
 * is a single-field index Firestore keeps by default; adding the equality on
 * `status` would need a composite index, and the emulator would not notice it
 * missing (AGENTS.md, "The emulator does not enforce composite indexes").
 * One person's connections are a few hundred documents at most.
 */

export interface ContactsDeps extends AppDeps {
  sendContactsExport: (store: Firestore, input: ContactsExportInput) => Promise<SendOutcome>;
  timeZone?: () => Promise<string>;
}

export const CONTACT_EXPORT_LIMIT = { hour: 5 };

const FORMATS = ['csv', 'vcard', 'both'] as const;
type Format = (typeof FORMATS)[number];

const millis = (t: unknown): number | undefined => {
  const v = t as { toMillis?: () => number } | undefined;
  return typeof v?.toMillis === 'function' ? v.toMillis() : undefined;
};

/** The caller's contacts, newest first. Exported for the tests. */
export async function contactRowsFor(db: Firestore, uid: string): Promise<ContactRow[]> {
  const snap = await db.collection(COLLECTIONS.connections).where('users', 'array-contains', uid).get();
  const accepted = snap.docs
    .map((d) => ({ id: d.id, c: d.data() as ConnectionDoc }))
    .filter(({ c }) => c.status === 'accepted' && c.eventId === EVENT_ID && Array.isArray(c.users) && c.users.includes(uid));
  if (!accepted.length) return [];

  // Only the caller's own note on each: `notes/{uid}`, never the other's.
  const noteSnaps = await db.getAll(
    ...accepted.map(({ id }) => db.collection(COLLECTIONS.connections).doc(id).collection(SUBCOLLECTIONS.notes).doc(uid)),
  );
  const notes = new Map<string, string>();
  noteSnaps.forEach((s, i) => {
    const note = s.exists ? (s.data() as ConnectionNoteDoc).note : undefined;
    if (typeof note === 'string' && note.trim()) notes.set(accepted[i].id, note.trim());
  });

  const rows: ContactRow[] = [];
  for (const { id, c } of accepted) {
    const other = c.users.find((u) => u !== uid);
    const card = other ? c.cards?.[other] : undefined;
    if (!other || !card?.email) continue;
    const note = notes.get(id);
    const connectedAtMs = millis(c.acceptedAt);
    rows.push({
      uid: other,
      name: card.name || card.email,
      email: card.email,
      ...(card.company ? { company: card.company } : {}),
      ...(card.title ? { title: card.title } : {}),
      ...(note ? { note } : {}),
      ...(connectedAtMs !== undefined ? { connectedAtMs } : {}),
    });
  }
  return rows.sort((a, b) => (b.connectedAtMs ?? 0) - (a.connectedAtMs ?? 0));
}

export async function exportContacts(deps: ContactsDeps, bearer: string | undefined, rawBody: unknown): Promise<AppResult> {
  const who = await appCaller(deps, bearer);
  if ('refused' in who) return who.refused;
  const format = (rawBody as { format?: unknown } | null)?.format;
  if (typeof format !== 'string' || !(FORMATS as readonly string[]).includes(format)) {
    return fail(400, 'invalid-argument', 'Choose a spreadsheet, a vCard file or both.');
  }
  const { db, now } = deps;
  const { caller } = who;
  const to = caller.email;

  const rows = await contactRowsFor(db, caller.uid);
  if (!rows.length) {
    return ok({ outcome: 'empty', to, count: 0, message: 'You have no contacts yet, so nothing was sent.' });
  }

  const allowed = await takeAllowance(
    db,
    [{ id: uidLimiterId('appcontacts', caller.uid), kind: 'app-contacts-export', caps: [{ max: CONTACT_EXPORT_LIMIT.hour, windowMs: HOUR_MS }] }],
    now,
  );
  if (!allowed) {
    return fail(429, 'resource-exhausted', 'You have asked for this a few times already. Try again in an hour.', {
      outcome: 'rate-limited',
    });
  }

  const [timeZone, name] = await Promise.all([
    deps.timeZone ? deps.timeZone() : Promise.resolve(TIME_ZONE),
    displayNameOf(db, caller),
  ]);
  const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
  const want = format as Format;
  const formats: ('csv' | 'vcard')[] = want === 'both' ? ['csv', 'vcard'] : [want];
  const attachments: EmailAttachment[] = [];
  if (formats.includes('csv')) attachments.push({ filename: 'contacts.csv', content: b64(contactsCsv(rows, timeZone)) });
  if (formats.includes('vcard')) {
    attachments.push({ filename: 'contacts.vcf', content: b64(contactsVCard(rows, EVENT.name)) });
  }

  const outcome = await deps.sendContactsExport(db, { to, name, count: rows.length, formats, attachments });
  return ok({ outcome, to, count: rows.length, message: exportMessage(outcome, to) });
}
