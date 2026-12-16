import {
  COLLECTIONS,
  EVENT_ID,
  LEAD_SETTINGS_DOC,
  SUBCOLLECTIONS,
  TIME_ZONE,
  exportFilename,
  isLeadRating,
  leadConsentWording,
  normaliseLeadAnswers,
  normaliseLeadNote,
  normaliseLeadTags,
  sponsorLeadRow,
  sponsorLeadsCsv,
  staffSponsorIds,
  type LeadQualifier,
  type SponsorContactsDoc,
  type SponsorDoc,
  type SponsorLeadRow,
  type SponsorLeadScanDoc,
} from '@kgc/shared';
import type { LeadsExportInput, SendOutcome } from '@kgc/scripts/src/lib/email';
import {
  HOUR_MS,
  guessesLocked,
  perHourAndDay,
  recordFailedGuess,
  takeAllowance,
} from '@kgc/scripts/src/lib/rate-limit';
import { staffSponsorsFor, syncStaffClaim } from '@kgc/scripts/src/lib/staff-claims';
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';

import {
  DOC_ID,
  appCaller,
  displayNameOf,
  fail,
  ok,
  uidLimiterId,
  type AppDeps,
  type AppResult,
  type Caller,
} from './app-auth-core';
import { resolveBadge, type ScannedAttendee } from './badge-resolve';

/**
 * Lead retrieval from the app (T563): booth staff scan a badge, the attendee
 * agrees on the phone, and the lead lands in `sponsors/{id}/leads/{reg}`.
 *
 * ── Who may add a lead ─────────────────────────────────────────────────────
 *
 * Whoever `sponsorContacts/{id}.staff` lists, checked live on every scan, save
 * and export. The `exhibitorStaff` claim is a copy for the app's reads only:
 * somebody removed from the list this minute still holds it for up to an
 * hour, and must not be able to add anybody in that hour.
 *
 * ── What the phone may say ────────────────────────────────────────────────
 *
 * The code off the badge, and the stand's own rating, tags, note and answers.
 * Never a name or an address: the person is resolved again from the code at
 * the moment of saving, as the exhibitor desk does (`exhibitor-leads.ts`), so
 * this is not an endpoint for writing an arbitrary person into a list.
 *
 * No Firestore sentinels: every time is a native `Date` (AGENTS.md gotcha 8),
 * and every optional field is left out rather than set to `undefined`.
 */

export interface LeadsDeps extends AppDeps {
  /** For the staff claim refresh. */
  auth?: Auth;
  /** `sendLeadsExport` from `@kgc/scripts/src/lib/email`, passed in so tests see the mail. */
  sendLeadsExport?: (store: Firestore, input: LeadsExportInput) => Promise<SendOutcome>;
  /** The event's time zone for the export's timestamps. `TIME_ZONE` when not given. */
  timeZone?: () => Promise<string>;
}

/**
 * Badge scans per staffer (T595, from T576). A busy stand scans a badge every
 * half minute or so; this is several times that, and caps a script.
 */
export const LEAD_SCAN_LIMIT = perHourAndDay(300, 1500);
/** The failure counter's scope: codes that match no badge, per staffer. */
const SCAN_MISS_SCOPE = 'appleads-scan';
const SCAN_SLOW_DOWN = 'Too many scans in a short time. Wait a few minutes, then try again.';

/** Five an hour per person: a phone mails a file, not a feed. */
export const LEAD_EXPORT_LIMIT = { hour: 5 };

const NOT_STAFF = 'You are not on the staff list for this stand. Ask the KGC team to add you.';

type Body = Record<string, unknown>;
const asBody = (b: unknown): Body => (b && typeof b === 'object' ? (b as Body) : {});

/** The stand, if this address is on its staff list right now. Live, never from the claim. */
export async function staffStand(
  db: Firestore,
  sponsorId: string,
  email: string,
): Promise<{ id: string; sponsor: SponsorDoc } | null> {
  const [sponsorSnap, contactsSnap] = await Promise.all([
    db.collection(COLLECTIONS.sponsors).doc(sponsorId).get(),
    db.collection(COLLECTIONS.sponsorContacts).doc(sponsorId).get(),
  ]);
  if (!sponsorSnap.exists || !contactsSnap.exists) return null;
  const sponsor = sponsorSnap.data() as SponsorDoc;
  if (sponsor.eventId !== EVENT_ID || sponsor.archivedAt) return null;
  const contacts = contactsSnap.data() as SponsorContactsDoc;
  if (contacts.eventId && contacts.eventId !== EVENT_ID) return null;
  const ids = staffSponsorIds(email, [{ sponsorId, staff: contacts.staff ?? [] }]);
  return ids.includes(sponsorId) ? { id: sponsorId, sponsor } : null;
}

/** The caller and their stand, or the answer to send instead. */
async function gate(
  deps: AppDeps,
  bearer: string | undefined,
  body: Body,
): Promise<{ caller: Caller; stand: { id: string; sponsor: SponsorDoc } } | { refused: AppResult }> {
  const who = await appCaller(deps, bearer);
  if ('refused' in who) return who;
  const sponsorId = body.sponsorId;
  if (typeof sponsorId !== 'string' || !DOC_ID.test(sponsorId)) {
    return { refused: fail(400, 'invalid-argument', 'Choose the stand you are scanning for.') };
  }
  const stand = await staffStand(deps.db, sponsorId, who.caller.email);
  if (!stand) return { refused: fail(403, 'permission-denied', NOT_STAFF, { outcome: 'not-staff' }) };
  return { caller: who.caller, stand };
}

const leadRef = (db: Firestore, sponsorId: string, registrationId: string) =>
  db.collection(COLLECTIONS.sponsors).doc(sponsorId).collection(SUBCOLLECTIONS.leads).doc(registrationId);

/** The attendee as the app shows them, without empty keys. */
function attendeeOut(a: ScannedAttendee): ScannedAttendee {
  return {
    registrationId: a.registrationId,
    name: a.name,
    email: a.email,
    ...(a.company ? { company: a.company } : {}),
    ...(a.title ? { title: a.title } : {}),
  };
}

/**
 * The attendee as the consent screen shows them, before they agree (T595).
 * No address: the stand gets it only once the attendee taps "I agree", in the
 * lead the save writes. `emailHint` lets the attendee see which of their
 * addresses would be shared without showing it to whoever holds the phone.
 */
export function attendeeBeforeConsent(
  a: ScannedAttendee,
): Omit<ScannedAttendee, 'email'> & { emailHint: string } {
  const { email, ...rest } = attendeeOut(a);
  return { ...rest, emailHint: maskEmail(email) };
}

/** `jane.doe@example.com` → `j•••@example.com`. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '';
  return `${email[0]}•••${email.slice(at)}`;
}

const SCAN_MESSAGES = {
  unknown: 'That badge is not on the attendee list.',
  'not-active': 'That ticket is no longer active.',
  unreadable: 'That is not a KGC badge. Scan the QR code on the front of the badge, or type the six-letter code under it.',
} as const;

// ---------------------------------------------------------------------------
// POST /api/app/staff/refresh
// ---------------------------------------------------------------------------

/**
 * Bring the caller's `exhibitorStaff` claim in line with the staff lists, and
 * say which stands they work. `changed` tells the app to force-refresh its ID
 * token so the new claim reaches its reads.
 */
export async function refreshStaff(deps: LeadsDeps, bearer: string | undefined): Promise<AppResult> {
  const who = await appCaller(deps, bearer);
  if ('refused' in who) return who.refused;
  if (!deps.auth) throw new Error('refreshStaff needs the Auth client.');
  const result = await syncStaffClaim(deps.db, deps.auth, { email: who.caller.email, uid: who.caller.uid });
  const sponsors = await staffSponsorsFor(deps.db, who.caller.email);
  return ok({ changed: result.changed, sponsors });
}

// ---------------------------------------------------------------------------
// POST /api/app/leads/scan
// ---------------------------------------------------------------------------

/** Who the badge belongs to and what they would share. Writes nothing. */
export async function scanLead(deps: LeadsDeps, bearer: string | undefined, rawBody: unknown): Promise<AppResult> {
  const body = asBody(rawBody);
  const g = await gate(deps, bearer, body);
  if ('refused' in g) return g.refused;
  const { db, now } = deps;

  // Per staffer (T595): every scan counts against `LEAD_SCAN_LIMIT`, and codes
  // that match no badge lock the staffer out for a while (ten in an hour,
  // thirty in a day), so the six-letter code cannot be walked.
  const [locked, allowed] = await Promise.all([
    guessesLocked(db, SCAN_MISS_SCOPE, g.caller.uid, now),
    takeAllowance(db, [{ id: uidLimiterId('appleads-scan', g.caller.uid), kind: 'app-leads-scan', caps: LEAD_SCAN_LIMIT }], now),
  ]);
  if (locked || !allowed) return fail(429, 'resource-exhausted', SCAN_SLOW_DOWN, { outcome: 'rate-limited' });

  const resolved = await resolveBadge(db, body.code);
  if (resolved.outcome === 'unknown') await recordFailedGuess(db, SCAN_MISS_SCOPE, g.caller.uid, now);
  if (resolved.outcome !== 'found') return ok({ outcome: resolved.outcome, message: SCAN_MESSAGES[resolved.outcome] });

  const existing = await leadRef(db, g.stand.id, resolved.attendee.registrationId).get();
  // A lead this stand already scanned, so the attendee agreed before and the
  // stand already holds their address. An attendee's own "request info" (no
  // `source`) is not one yet: staff can still scan and save over it.
  if (existing.exists && (existing.data() as { source?: unknown }).source === 'app-scan') {
    return ok({
      outcome: 'already',
      attendee: attendeeOut(resolved.attendee),
      lead: sponsorLeadRow(existing.id, existing.data() as Record<string, unknown>),
    });
  }
  return ok({
    outcome: 'found',
    attendee: attendeeBeforeConsent(resolved.attendee),
    wording: leadConsentWording(g.stand.sponsor.name),
  });
}

// ---------------------------------------------------------------------------
// POST /api/app/leads/save
// ---------------------------------------------------------------------------

async function qualifiersOf(db: Firestore, sponsorId: string): Promise<LeadQualifier[]> {
  const snap = await db
    .collection(COLLECTIONS.sponsors)
    .doc(sponsorId)
    .collection(SUBCOLLECTIONS.leadSettings)
    .doc(LEAD_SETTINGS_DOC)
    .get();
  const q = (snap.data() as { qualifiers?: unknown } | undefined)?.qualifiers;
  return Array.isArray(q) ? (q as LeadQualifier[]) : [];
}

/**
 * Record the lead, because the attendee agreed on the staff member's phone.
 *
 * `create` inside a transaction: a second save of the same badge finds the
 * stand's own lead and answers `already`, and `scannedAt` can never be moved
 * to a later conversation. The one document it does replace is an attendee's
 * own "request info" on the same path, which becomes a proper lead with their
 * message kept as the note.
 */
export async function saveLead(deps: LeadsDeps, bearer: string | undefined, rawBody: unknown): Promise<AppResult> {
  const body = asBody(rawBody);
  const g = await gate(deps, bearer, body);
  if ('refused' in g) return g.refused;
  const { db, now } = deps;

  const resolved = await resolveBadge(db, body.code);
  if (resolved.outcome !== 'found') return ok({ outcome: resolved.outcome, message: SCAN_MESSAGES[resolved.outcome] });
  const attendee = resolved.attendee;

  const [qualifiers, scannerName] = await Promise.all([qualifiersOf(db, g.stand.id), displayNameOf(db, g.caller)]);
  const tags = normaliseLeadTags(body.tags);
  const note = typeof body.note === 'string' ? normaliseLeadNote(body.note) : null;
  const answers = normaliseLeadAnswers(body.answers, qualifiers);

  const lead = (keptNote: string | null): SponsorLeadScanDoc => ({
    eventId: EVENT_ID,
    sponsorId: g.stand.id,
    registrationId: attendee.registrationId,
    source: 'app-scan',
    name: attendee.name,
    email: attendee.email,
    ...(attendee.company ? { company: attendee.company } : {}),
    ...(attendee.title ? { title: attendee.title } : {}),
    ...(isLeadRating(body.rating) ? { rating: body.rating } : {}),
    ...(tags.length ? { tags } : {}),
    ...(keptNote ? { note: keptNote } : {}),
    ...(Object.keys(answers).length ? { answers } : {}),
    scannedBy: { uid: g.caller.uid, name: scannerName, email: g.caller.email },
    // One native Date for both: the moment of the conversation and of the
    // agreement are the same moment.
    scannedAt: now as unknown as SponsorLeadScanDoc['scannedAt'],
    consent: {
      grantedAt: now as unknown as SponsorLeadScanDoc['consent']['grantedAt'],
      wording: leadConsentWording(g.stand.sponsor.name),
      source: 'badge-scan-app',
    },
  });

  const ref = leadRef(db, g.stand.id, attendee.registrationId);
  const outcome = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) {
      tx.create(ref, lead(note));
      return 'saved' as const;
    }
    const current = snap.data() as { source?: unknown; message?: unknown };
    if (current.source === 'app-scan') return 'already' as const;
    // The attendee's own request: replaced whole, their message kept as the
    // note unless staff typed one.
    const kept = note ?? (typeof current.message === 'string' ? normaliseLeadNote(current.message) : null);
    tx.set(ref, lead(kept));
    return 'saved' as const;
  });

  return ok({
    outcome,
    registrationId: attendee.registrationId,
    name: attendee.name,
    ...(outcome === 'already' ? { message: `${attendee.name} is already on your list.` } : {}),
  });
}

// ---------------------------------------------------------------------------
// POST /api/app/leads/export
// ---------------------------------------------------------------------------

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'stand';

/** The stand's leads as a spreadsheet, mailed to the caller's own sign-in address. */
export async function exportLeads(deps: LeadsDeps, bearer: string | undefined, rawBody: unknown): Promise<AppResult> {
  const body = asBody(rawBody);
  const g = await gate(deps, bearer, body);
  if ('refused' in g) return g.refused;
  const { db, now } = deps;
  if (!deps.sendLeadsExport) throw new Error('exportLeads needs a sender.');

  const allowed = await takeAllowance(
    db,
    [{ id: uidLimiterId('appleads', g.caller.uid), kind: 'app-leads-export', caps: [{ max: LEAD_EXPORT_LIMIT.hour, windowMs: HOUR_MS }] }],
    now,
  );
  if (!allowed) {
    return fail(429, 'resource-exhausted', 'You have asked for this a few times already. Try again in an hour.', {
      outcome: 'rate-limited',
    });
  }

  const [snap, qualifiers, timeZone, name] = await Promise.all([
    db.collection(COLLECTIONS.sponsors).doc(g.stand.id).collection(SUBCOLLECTIONS.leads).get(),
    qualifiersOf(db, g.stand.id),
    deps.timeZone ? deps.timeZone() : Promise.resolve(TIME_ZONE),
    displayNameOf(db, g.caller),
  ]);
  const rows: SponsorLeadRow[] = snap.docs
    .map((d) => sponsorLeadRow(d.id, d.data() as Record<string, unknown>))
    .sort((a, b) => (b.scannedAtMs ?? 0) - (a.scannedAtMs ?? 0));
  const to = g.caller.email;
  if (!rows.length) {
    return ok({ outcome: 'empty', to, count: 0, message: 'Your stand has no leads yet, so nothing was sent.' });
  }

  const csv = sponsorLeadsCsv(rows, qualifiers, timeZone);
  const outcome = await deps.sendLeadsExport(db, {
    to,
    name,
    sponsorName: g.stand.sponsor.name,
    count: rows.length,
    attachments: [
      { filename: exportFilename(`leads-${slug(g.stand.sponsor.name)}`, now), content: Buffer.from(csv, 'utf8').toString('base64') },
    ],
  });
  return ok({ outcome, to, count: rows.length, message: exportMessage(outcome, to) });
}

/** The sentence for an export's outcome, shared with the contacts export. */
export function exportMessage(outcome: SendOutcome, to: string): string {
  if (outcome === 'sent') return `Sent to ${to}.`;
  if (outcome === 'skipped') return 'Email is not switched on yet, so nothing was sent.';
  return `The email to ${to} could not be sent. Try again in a few minutes.`;
}
