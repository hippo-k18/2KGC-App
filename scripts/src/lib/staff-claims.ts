import {
  COLLECTIONS,
  EVENT_ID,
  EXHIBITOR_STAFF_CLAIM,
  sameStaffClaim,
  staffClaimValue,
  staffSponsorIds,
  type SponsorContactsDoc,
  type SponsorDoc,
} from '@kgc/shared';
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';

import { normaliseEmail } from './ids.js';

/**
 * The `exhibitorStaff` claim (T563): which sponsors' stands an app account
 * scans leads for.
 *
 * The truth is `sponsorContacts/{id}.staff`, which only the team edits since
 * sponsor self-onboarding was switched off (T551). The claim is a copy, so the
 * app's rules can let staff read their stand's leads without a document read.
 * It is recomputed in two places:
 *
 * - the website's `/api/app/staff/refresh`, which the app calls after sign-in
 *   and when Me opens, so somebody added this morning gets in;
 * - the dashboard, whenever a sponsor's staff list is saved or the sponsor is
 *   archived or restored, so somebody removed loses it at their next token
 *   refresh (at most an hour) rather than at their next sign-in.
 *
 * Every write to leads still checks the staff list itself, live, on the
 * website: the claim decides what a phone may read, never who may add a lead.
 *
 * No Firestore sentinels here (AGENTS.md gotcha 8): this module only reads.
 */

/** The sponsors that list this address as staff and are still live (not archived, still on file). */
export async function staffSponsorsFor(
  db: Firestore,
  email: string,
): Promise<{ id: string; name: string; boothLocation?: string }[]> {
  const address = normaliseEmail(email);
  if (!address) return [];
  // The whole event's contact lists: a few dozen documents. Read whole rather
  // than by `staffEmails`, so a list saved before T563 still counts.
  const snap = await db.collection(COLLECTIONS.sponsorContacts).where('eventId', '==', EVENT_ID).get();
  const contacts = snap.docs.map((d) => {
    const c = d.data() as SponsorContactsDoc;
    return { sponsorId: c.sponsorId || d.id, staff: c.staff ?? [] };
  });
  const ids = staffSponsorIds(address, contacts);
  if (!ids.length) return [];
  const docs = await db.getAll(...ids.map((id) => db.collection(COLLECTIONS.sponsors).doc(id)));
  return docs
    .filter((d) => d.exists)
    .map((d) => ({ id: d.id, s: d.data() as SponsorDoc }))
    .filter(({ s }) => !s.archivedAt && s.eventId === EVENT_ID)
    .map(({ id, s }) => ({ id, name: s.name, ...(s.boothLocation ? { boothLocation: s.boothLocation } : {}) }));
}

export interface StaffClaimResult {
  uid: string | null;
  sponsorIds: string[];
  /** The claim was written. */
  changed: boolean;
}

/**
 * Bring one account's claim in line with the staff lists. Other claims are
 * carried over untouched; an account with no `registered` claim is left alone
 * (it has never signed in to the app, and sign-in stamps it later).
 */
export async function syncStaffClaim(
  db: Firestore,
  auth: Auth,
  input: { email: string; uid?: string },
): Promise<StaffClaimResult> {
  const sponsors = await staffSponsorsFor(db, input.email);
  const sponsorIds = sponsors.map((s) => s.id);
  let user;
  try {
    user = input.uid ? await auth.getUser(input.uid) : await auth.getUserByEmail(normaliseEmail(input.email));
  } catch (err) {
    if ((err as { code?: string }).code === 'auth/user-not-found') return { uid: null, sponsorIds, changed: false };
    throw err;
  }
  const claims = { ...(user.customClaims ?? {}) } as Record<string, unknown>;
  // Only the address the account holds counts: a uid looked up some other way
  // must not borrow a staff list by name.
  if (normaliseEmail(user.email ?? '') !== normaliseEmail(input.email)) {
    return { uid: user.uid, sponsorIds: [], changed: false };
  }
  const next = staffClaimValue(sponsorIds);
  if (sameStaffClaim(claims[EXHIBITOR_STAFF_CLAIM], next)) return { uid: user.uid, sponsorIds, changed: false };
  if (claims.registered !== true && next) return { uid: user.uid, sponsorIds, changed: false };
  if (next) claims[EXHIBITOR_STAFF_CLAIM] = next;
  else delete claims[EXHIBITOR_STAFF_CLAIM];
  await auth.setCustomUserClaims(user.uid, claims);
  return { uid: user.uid, sponsorIds, changed: true };
}
