/**
 * The Workshops ticket includes the Healthcare and Life Sciences Symposium
 * (T583, Thomas's decision on the Dec 9 call). HCLS falls on the second
 * workshop day, so there is no separate HCLS ticket: it comes with Workshops,
 * and All Access still includes it as part of the whole week.
 *
 * One place for the wording, so the website's /hcls page and the confirmation
 * emails say the same day and the same name. The /tickets card reads its words
 * from `ticketTypes/workshops` in Firestore (tagline, includes and the badge
 * pill), not from here.
 */

export const HCLS_NAME = 'Healthcare and Life Sciences Symposium';
export const HCLS_DAY = 'Tuesday, May 4';

/** The two tickets that get you into HCLS, cheapest first. */
export const HCLS_TICKETS = [
  { id: 'workshops', name: 'Workshops' },
  { id: 'all-access', name: 'All Access' },
] as const;

/** The badge pill on the Workshops card on /tickets. */
export const HCLS_BADGE = 'Includes HCLS';

/** What the confirmation email's "Includes" row says. */
export const HCLS_INCLUDED_LINE = `HCLS Symposium, ${HCLS_DAY}`;

/**
 * Whether a confirmation for this ticket label should say HCLS is included.
 *
 * The label is the badge label the email already prints: "Workshops" on its
 * own, or "Main Conference + Workshops" when Workshops was added to a
 * conference ticket. Matched on the whole word so "Workshop materials" or a
 * name that merely contains the letters cannot trigger it. All Access is left
 * as it was: the request was for the Workshops ticket.
 */
export function ticketIncludesHcls(ticketType: string | null | undefined): boolean {
  return /\bWorkshops\b/i.test(ticketType ?? '');
}

/** The fields of `ticketTypes/workshops` the data change looks at. */
export interface WorkshopsCopy {
  badge?: string | null;
  tagline?: string | null;
  includes?: readonly string[] | null;
}

/** Mentions HCLS by its short or full name. */
function mentionsHcls(s: string | null | undefined): boolean {
  return /\bHCLS\b|Healthcare and Life Sciences/i.test(s ?? '');
}

/**
 * What `scripts/ops/workshops-hcls.ts` would write to `ticketTypes/workshops`,
 * or an empty object when the document already says it all.
 *
 * Only what is missing. Somebody may have edited the tagline or the list on
 * the dashboard already (the live document had both on 2026-12-15), and their
 * wording wins: a field that already mentions HCLS is left alone. The badge is
 * set unless it already names HCLS; an unrelated badge is replaced, because
 * the card has room for one pill and this is the one the request asked for.
 */
export function workshopsHclsPatch(
  doc: WorkshopsCopy,
  seed: { tagline: string; includes: readonly string[] },
): Partial<{ badge: string; tagline: string; includes: string[] }> {
  const patch: Partial<{ badge: string; tagline: string; includes: string[] }> = {};
  if (!mentionsHcls(doc.badge)) patch.badge = HCLS_BADGE;
  if (!mentionsHcls(doc.tagline)) patch.tagline = seed.tagline;
  const includes = doc.includes ?? [];
  if (!includes.some(mentionsHcls)) {
    const line = seed.includes.find(mentionsHcls);
    if (line) {
      // After the first line ("Every in-person workshop, Monday and Tuesday"), as in the seed.
      patch.includes = includes.length ? [includes[0], line, ...includes.slice(1)] : [line];
    }
  }
  return patch;
}
