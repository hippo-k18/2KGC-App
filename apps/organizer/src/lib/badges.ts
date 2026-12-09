import 'server-only';

import { CATEGORY_COLOR_HEX, COLLECTIONS, EVENT_ID, ticketLabel, type BadgeSize, type RegistrationDoc, type UserDoc } from '@kgc/shared';
import { attendeeCategories } from './attendee-categories';
import { db } from './firestore';
import { badgeBand, badgeSize } from './kiosk-core';
import { readSettings, SETTINGS_KEYS } from './settings';
/**
 * The badge QR is drawn with the attendee app's own encoder, reached through
 * `./qr` — which holds the reasoning for why it is that encoder and not a
 * second one, and which is now the single path builder in this app rather than
 * the two that used to sit here and in `apps/web`.
 */
import { qrPath } from './qr';

/**
 * Data and geometry for Attendees → Name Badges.
 *
 * ── The row type has no email field, and that is the point ──────────────────
 *
 * A badge is held up in a hall, photographed, and left on a table. AGENTS.md
 * settles what may appear on one: the QR payload is `qrSecret` alone, never an
 * email, never a uid, never a `registrationId`. Rather than restate that as a
 * rule the badge template is trusted to follow, `BadgeRow` simply does not
 * carry an address or an id that identifies a person — a template cannot print
 * a field it was never given, and a future edit to the template cannot leak one
 * without first changing this file and reading this comment.
 *
 * `claimCode` is absent for a related reason and it is a decision, not an
 * oversight. `RegistrationDoc.claimCode` describes itself as printable on a
 * badge, but it is a **sign-in** credential while `qrSecret` grants attendance
 * and nothing else. Printing both on one piece of card collapses the separation
 * the two fields exist to maintain: photograph that badge and you are not
 * merely checked in as somebody, you are signed in as them. The accepted threat
 * in AGENTS.md is the first and explicitly not the second.
 */

export interface BadgeRow {
  /** Opaque server-minted id. Shown nowhere on the badge — it is a filter key. */
  registrationId: string;
  name: string;
  company?: string;
  title?: string;
  ticketType?: string;
  status: RegistrationDoc['status'];
  /** The organizer's label. Prints as the coloured band along the foot of the badge. */
  categoryId?: string;
  category?: string;
  /** The whole QR payload. Never rendered as text. */
  qrSecret: string;
}

/**
 * Every registration, with the company and job title the app knows about.
 *
 * Two queries, each a single `where('eventId', '==', …)`, joined in memory on
 * the lower-cased email address. The rule is the one every read in this
 * dashboard follows: a `where` plus an `orderBy` on a second field needs a
 * composite index entry this repo does not declare, the emulator does not
 * enforce indexes, so such a query passes locally and fails in production with
 * `failed-precondition`. AGENTS.md records two screens shipping broken exactly
 * that way. Fifty-odd documents sort in microseconds here instead.
 *
 * The email addresses used for the join are local variables and never reach the
 * returned rows, for the reason in the header above.
 */
export async function listBadgeRows(): Promise<BadgeRow[]> {
  const [regSnap, userSnap] = await Promise.all([
    db().collection(COLLECTIONS.registrations).where('eventId', '==', EVENT_ID).get(),
    db().collection(COLLECTIONS.users).where('eventId', '==', EVENT_ID).get(),
  ]);

  const key = (e: string | undefined) => (e ?? '').trim().toLowerCase();
  const profiles = new Map<string, { company?: string; title?: string; name: string }>();
  for (const d of userSnap.docs) {
    const u = d.data() as UserDoc;
    profiles.set(key(u.email), { company: u.company, title: u.title, name: u.name });
  }

  return regSnap.docs
    .map((d) => {
      const r = d.data() as RegistrationDoc;
      const p = profiles.get(key(r.email));
      return {
        registrationId: d.id,
        /**
         * The registration's own name wins over the profile's. It is what the
         * buyer typed at checkout, and a badge that disagrees with the name on
         * the ticket is an argument at the desk.
         */
        name: r.name ?? p?.name ?? '(no name yet)',
        company: p?.company,
        title: p?.title,
        // The whole badge: "Main Conference + Workshops".
        ticketType: ticketLabel(r) || undefined,
        status: r.status,
        categoryId: r.categoryId,
        category: r.category,
        qrSecret: r.qrSecret,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * One badge symbol as a single SVG path, at error-correction level M.
 *
 * A named wrapper rather than a direct `qrPath` call at the call site, because
 * the argument is a credential: a screen that reaches for `badgeQr` is holding
 * a `qrSecret`, and the type of the thing it prints is worth stating in the
 * name. Level M is the badge's level — see `./qr` for why a link QR uses Q.
 */
export function badgeQr(qrSecret: string): { d: string; size: number } {
  return qrPath(qrSecret, 'M');
}

/**
 * Re-exported so a badge screen imports its geometry from one place.
 *
 * The constant itself lives in `./qr` beside the path builder that assumes it.
 */
export { QR_QUIET_ZONE } from './qr';

// ---------------------------------------------------------------------------
// One badge, on demand: the kiosk and the desk's reprint (T535)
// ---------------------------------------------------------------------------

/**
 * Everything one printed badge needs, and nothing that identifies the person
 * beyond what is printed on it. The QR arrives as an SVG path, not as the
 * `qrSecret` text, so the secret is never a string in the kiosk's page.
 */
export interface BadgeData {
  name: string;
  title?: string;
  company?: string;
  band: { label: string; band: string; text: string } | null;
  qr: { d: string; size: number };
}

/** The organizer's badge layout (Attendees › Name Badges), with the size checked. */
export async function readBadgeLayout(): Promise<{ size: BadgeSize; showTitle: boolean; showCompany: boolean; showLogo: boolean }> {
  const s = await readSettings(SETTINGS_KEYS.badgeLayout);
  return { size: badgeSize(s.size), showTitle: s.showTitle, showCompany: s.showCompany, showLogo: s.showLogo };
}

/**
 * The badge for one registration, from the registration itself (no list read).
 * The profile's company and title win over what an organizer typed on the
 * registration, the same order as the attendee list. Null for a registration
 * that does not exist.
 */
export async function badgeFor(registrationId: string): Promise<BadgeData | null> {
  const snap = await db().collection(COLLECTIONS.registrations).doc(registrationId).get();
  if (!snap.exists) return null;
  const r = snap.data() as RegistrationDoc;
  if (r.eventId !== EVENT_ID) return null;
  const [userSnap, { categories }] = await Promise.all([
    r.email
      ? db().collection(COLLECTIONS.users).where('email', '==', r.email).limit(3).get()
      : Promise.resolve(null),
    attendeeCategories(),
  ]);
  const profile = userSnap?.docs.map((d) => d.data() as UserDoc).find((u) => u.eventId === EVENT_ID);
  const cat = categories.find((c) => c.id === r.categoryId);
  const colour = cat ? CATEGORY_COLOR_HEX[cat.color] : undefined;
  return {
    name: r.name ?? profile?.name ?? '',
    title: profile?.title || r.title || undefined,
    company: profile?.company || r.company || undefined,
    band: badgeBand(ticketLabel(r) || undefined, cat && colour ? { name: cat.name, ...colour } : undefined),
    qr: badgeQr(r.qrSecret),
  };
}
