import {
  EXHIBITOR_STAFF_CLAIM,
  LEAD_OPTION_MAX,
  LEAD_OPTIONS_MAX,
  LEAD_QUALIFIERS_MAX,
  LEAD_QUESTION_MAX,
  LEAD_TAG_MAX,
  LEAD_TAGS_MAX,
  normaliseLeadTags,
  normaliseQualifiers,
  type LeadQualifier,
  type SponsorLeadRow,
} from '@kgc/shared';

/**
 * Lead retrieval on Sponsor Manager (T563), the parts with no Firestore in
 * them: reading the qualifier editor's form, what a staff member's account
 * means for scanning, and the sentence a save ends with. Tested in
 * `sponsor-leads-core.test.ts`.
 *
 * The normalising itself is `normaliseQualifiers` and `normaliseLeadTags` in
 * `@kgc/shared`, which the app and the website use too. This file only turns
 * the editor's fields into their input and refuses, with a reason per field,
 * what they would otherwise drop without a word.
 */

/** Field names in the editor: `q0_label`, `q0_kind`, `q0_options`, `q0_id`. */
export const qualifierField = (i: number, part: 'id' | 'label' | 'kind' | 'options') => `q${i}_${part}`;

export interface LeadSettingsInput {
  qualifiers: LeadQualifier[];
  tags: string[];
  fieldErrors: Record<string, string>;
}

const lines = (s: string) =>
  s
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

/**
 * The editor's fields to qualifiers and tags.
 *
 * A row with neither a question nor options is an empty slot and is skipped.
 * Anything the shared normaliser would quietly drop (a choice with one option,
 * options with no question, an over-long label) is an error on that field
 * instead, so the organizer never saves a question that then is not there.
 */
export function readLeadSettingsForm(get: (name: string) => string | null | undefined): LeadSettingsInput {
  const fieldErrors: Record<string, string> = {};
  const raw: { id?: string; label: string; kind: 'choice' | 'text'; options: string[] }[] = [];

  // Count posted rows by their label field, so a hand-made request with
  // fifty rows is refused rather than cut to ten.
  let posted = 0;
  while (get(qualifierField(posted, 'label')) !== null && get(qualifierField(posted, 'label')) !== undefined) {
    posted += 1;
    if (posted > 100) break;
  }

  for (let i = 0; i < posted; i += 1) {
    const label = String(get(qualifierField(i, 'label')) ?? '').replace(/\s+/g, ' ').trim();
    const kindRaw = String(get(qualifierField(i, 'kind')) ?? 'choice');
    const options = lines(String(get(qualifierField(i, 'options')) ?? ''));
    const id = String(get(qualifierField(i, 'id')) ?? '').trim();
    const kind = kindRaw === 'text' ? 'text' : kindRaw === 'choice' ? 'choice' : null;

    if (!label && (kind === 'text' || !options.length)) continue;
    const at = (part: 'label' | 'kind' | 'options', msg: string) => {
      fieldErrors[qualifierField(i, part)] ??= msg;
    };
    if (!label) at('label', 'Write the question, or clear its options.');
    if (label.length > LEAD_QUESTION_MAX) at('label', `Keep the question under ${LEAD_QUESTION_MAX} characters.`);
    if (!kind) at('kind', 'Choose Multiple choice or Short answer.');
    if (kind === 'choice') {
      if (options.length < 2) at('options', 'Give at least two options, one per line.');
      if (options.length > LEAD_OPTIONS_MAX) at('options', `Up to ${LEAD_OPTIONS_MAX} options.`);
      if (options.some((o) => o.length > LEAD_OPTION_MAX)) {
        at('options', `Keep each option under ${LEAD_OPTION_MAX} characters.`);
      }
      if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) {
        at('options', 'Each option once.');
      }
    }
    raw.push({ ...(id ? { id } : {}), label, kind: kind ?? 'choice', options: kind === 'choice' ? options : [] });
  }

  if (raw.length > LEAD_QUALIFIERS_MAX) {
    fieldErrors.qualifiers = `Up to ${LEAD_QUALIFIERS_MAX} questions.`;
  }

  const tagList = String(get('tags') ?? '')
    .split(',')
    .map((t) => t.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (tagList.some((t) => t.length > LEAD_TAG_MAX)) fieldErrors.tags = `Keep each tag under ${LEAD_TAG_MAX} characters.`;
  else if (tagList.length > LEAD_TAGS_MAX) fieldErrors.tags = `Up to ${LEAD_TAGS_MAX} tags.`;

  if (Object.keys(fieldErrors).length) return { qualifiers: [], tags: [], fieldErrors };
  return { qualifiers: normaliseQualifiers(raw), tags: normaliseLeadTags(tagList), fieldErrors };
}

/** What a staff address means for scanning at this sponsor's stand. */
export type StaffAppStatus = 'scanning' | 'account' | 'none';

export const STAFF_APP_LABELS: Record<StaffAppStatus, string> = {
  scanning: 'Can scan leads',
  account: 'Has an account, cannot scan yet',
  none: 'No app account yet',
};

/**
 * `scanning` when the account's claim lists this sponsor. An account without
 * it has not signed in to the app with a ticket yet (sign-in adds the claim),
 * or the sponsor is archived.
 */
export function staffAppStatus(
  user: { customClaims?: Record<string, unknown> | null } | null | undefined,
  sponsorId: string,
): StaffAppStatus {
  if (!user) return 'none';
  const claim = user.customClaims?.[EXHIBITOR_STAFF_CLAIM];
  return Array.isArray(claim) && claim.includes(sponsorId) ? 'scanning' : 'account';
}

/** "2 staff have the app and can scan leads." for the end of a save message. Empty with no staff. */
export function staffScanSentence(statuses: readonly StaffAppStatus[]): string {
  if (!statuses.length) return '';
  const n = statuses.filter((s) => s === 'scanning').length;
  if (n === 0) return 'No staff can scan leads yet: they need to sign in to the KGC app with the address listed here.';
  if (n === statuses.length) {
    return n === 1 ? 'The one staff member can scan leads in the app.' : `All ${n} staff can scan leads in the app.`;
  }
  return `${n} of ${statuses.length} staff can scan leads in the app. The others need to sign in with the address listed here.`;
}

/** Newest scan first; undated rows last, then by name. */
export function leadRowsNewestFirst<T extends Pick<SponsorLeadRow, 'scannedAtMs' | 'name'>>(rows: readonly T[]): T[] {
  return [...rows].sort(
    (a, b) => (b.scannedAtMs ?? -1) - (a.scannedAtMs ?? -1) || a.name.localeCompare(b.name),
  );
}

/** `kgc-leads-acme-2026-12-12.csv`. The id is already a safe slug (`isDocId`). */
export function sponsorLeadsFilename(sponsorId: string, on: Date): string {
  return `kgc-leads-${sponsorId}-${on.toISOString().slice(0, 10)}.csv`;
}
