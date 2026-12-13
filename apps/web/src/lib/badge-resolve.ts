import { COLLECTIONS, EVENT_ID, readScannedCode, type RegistrationDoc } from '@kgc/shared';
import type { Firestore } from 'firebase-admin/firestore';

/**
 * A scanned badge to the person wearing it: the one lookup both lead desks
 * make, the exhibitor link desk (`exhibitor-leads.ts`) and booth staff in the
 * app (`app-leads-core.ts`, T563).
 *
 * The store is passed in, so this file has no `server-only` import and runs
 * under plain Vitest with a fake store.
 *
 * ⚠️ **This writes nothing**, and it never looks anybody up by name or
 * address: the only way in is a code that came off a badge, matched on
 * `qrSecret` or on the six-character `claimCode` printed under it.
 *
 * The lookup is a single-field equality query, not a scan of the collection:
 * `qrSecret` has no `fieldOverrides` entry, so it is singly indexed by default
 * and this works in production as well as on the emulator.
 */

export interface ScannedAttendee {
  registrationId: string;
  name: string;
  email: string;
  company?: string;
  title?: string;
}

export type BadgeResolution =
  | { outcome: 'found'; attendee: ScannedAttendee }
  /** Nothing matches that code. */
  | { outcome: 'unknown' }
  /** A ticket that is no longer active: refunded, cancelled or transferred. */
  | { outcome: 'not-active' }
  /** The code is not the shape of a badge or a claim code at all. */
  | { outcome: 'unreadable' };

export async function resolveBadge(store: Firestore, rawCode: unknown): Promise<BadgeResolution> {
  const parsed = typeof rawCode === 'string' ? readScannedCode(rawCode) : null;
  if (!parsed) return { outcome: 'unreadable' };

  const field = parsed.kind === 'badge' ? 'qrSecret' : 'claimCode';
  const snap = await store.collection(COLLECTIONS.registrations).where(field, '==', parsed.code).limit(2).get();

  const doc = snap.docs.find((d) => (d.data() as RegistrationDoc).eventId === EVENT_ID);
  if (!doc) return { outcome: 'unknown' };

  const reg = doc.data() as RegistrationDoc;
  /*
   * A refunded or transferred badge resolves to a document (it is kept so the
   * check-in desk has an answer) but it is not somebody who may be added to a
   * mailing list on the strength of it.
   */
  if (reg.status !== 'active') return { outcome: 'not-active' };

  /*
   * Company and job title come from the attendee's own profile where they
   * have one, and from the registration otherwise.
   *
   * That is the order `RegistrationDoc.title` already states for the name
   * badge ("the attendee's own profile wins wherever both exist"), and it is
   * the right one here for a stronger reason: the consent sentence says "your
   * company and job title", and the version the attendee typed themselves is
   * the one they mean. A registration's copy is what an organizer typed to
   * print a badge, which is often a purchase-order company rather than the
   * one on their card.
   *
   * ⚠️ No other field of the profile is read, and the privacy switches on it
   * are deliberately not consulted. `visibleInDirectory` is about being listed
   * to a thousand attendees; this is one person, standing at a stand, agreeing
   * on screen. Reading anything else here (the bio, the interests, the photo)
   * would be sharing something nobody was asked about.
   */
  let company = reg.company?.trim() || undefined;
  let title = reg.title?.trim() || undefined;
  if (reg.claimedByUid) {
    try {
      const profile = await store.collection(COLLECTIONS.users).doc(reg.claimedByUid).get();
      const u = profile.data() as { company?: string; title?: string } | undefined;
      company = u?.company?.trim() || company;
      title = u?.title?.trim() || title;
    } catch (err) {
      // The registration is enough to record a lead. A profile that cannot be
      // read costs two optional columns, not the scan.
      console.error('[badge-resolve] could not read the profile for a scan', err);
    }
  }

  return {
    outcome: 'found',
    attendee: {
      registrationId: doc.id,
      name: reg.name?.trim() || reg.email,
      email: reg.email,
      company,
      title,
    },
  };
}
