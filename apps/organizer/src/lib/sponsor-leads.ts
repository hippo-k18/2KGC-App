import 'server-only';

import { getAuth } from 'firebase-admin/auth';
import { FieldValue } from 'firebase-admin/firestore';
import {
  COLLECTIONS,
  EVENT_ID,
  LEAD_SETTINGS_DOC,
  SUBCOLLECTIONS,
  normaliseLeadTags,
  normaliseQualifiers,
  sponsorLeadRow,
  sponsorLeadsCsv,
  type LeadQualifier,
  type LeadSettingsDoc,
  type SponsorLeadRow,
} from '@kgc/shared';
import { appendAudit } from './audit';
import { recordError } from './errors';
import { db } from './firestore';
import { SponsorAdminError, authReachable } from './sponsor-admin';
import { leadRowsNewestFirst, staffAppStatus, type StaffAppStatus } from './sponsor-leads-core';
import { isDocId } from './team-core';

/**
 * Lead retrieval on Sponsor Manager (T563): a sponsor's qualifier questions,
 * the leads their booth staff scanned in the app, and whether each staff
 * address can scan yet.
 *
 * Leads are written by the website when staff scan a badge in the app
 * (`sponsors/{id}/leads/{registrationId}`). The dashboard only reads them.
 * The questions are the dashboard's own, at `sponsors/{id}/leadSettings/config`,
 * and the app reads them to ask staff about each lead.
 *
 * Every read is one sponsor's subcollection, addressed by that sponsor's id,
 * so one sponsor's screen or file cannot carry another's leads.
 */

function assertSponsorId(id: string): void {
  if (!isDocId(id)) throw new SponsorAdminError('That is not a usable sponsor id.');
}

const sponsorRef = (id: string) => db().collection(COLLECTIONS.sponsors).doc(id);
const settingsRef = (id: string) => sponsorRef(id).collection(SUBCOLLECTIONS.leadSettings).doc(LEAD_SETTINGS_DOC);

export interface LeadSettingsView {
  qualifiers: LeadQualifier[];
  tags: string[];
}

export async function getLeadSettings(sponsorId: string): Promise<LeadSettingsView> {
  assertSponsorId(sponsorId);
  const snap = await settingsRef(sponsorId).get();
  const d = (snap.data() ?? {}) as Partial<LeadSettingsDoc>;
  // Normalised on the way out too, so a hand-edited document cannot break the editor.
  return { qualifiers: normaliseQualifiers(d.qualifiers), tags: normaliseLeadTags(d.tags) };
}

/**
 * Replaces the sponsor's questions and suggested tags. Input is normalised
 * here whatever the caller did, so this function is the boundary.
 *
 * Changing a question's wording keeps its id and so its answers. Removing a
 * question leaves its answers on the leads, unshown, and the export drops the
 * column.
 */
export async function saveLeadSettings(
  actor: string,
  sponsorId: string,
  input: { qualifiers: unknown; tags: unknown },
): Promise<{ changed: boolean; settings: LeadSettingsView }> {
  assertSponsorId(sponsorId);
  if (!(await sponsorRef(sponsorId).get()).exists) {
    throw new SponsorAdminError('That sponsor is no longer on the list.');
  }
  const qualifiers = normaliseQualifiers(input.qualifiers);
  const tags = normaliseLeadTags(input.tags);
  const before = await getLeadSettings(sponsorId);
  const settings = { qualifiers, tags };
  if (JSON.stringify(before) === JSON.stringify(settings)) return { changed: false, settings };
  // A whole-document `set`: `qualifiers` is a list and `tags` a list, so there
  // is no nested map for a merge to leave stale keys in.
  await settingsRef(sponsorId).set({
    eventId: EVENT_ID,
    sponsorId,
    qualifiers,
    tags,
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy: actor,
  });
  await appendAudit({
    actor,
    action: 'sponsor.leadSettings',
    targetPath: `${COLLECTIONS.sponsors}/${sponsorId}/${SUBCOLLECTIONS.leadSettings}/${LEAD_SETTINGS_DOC}`,
    targetId: sponsorId,
    before: { questions: before.qualifiers.map((q) => q.label), tags: before.tags },
    after: { questions: qualifiers.map((q) => q.label), tags },
  });
  return { changed: true, settings };
}

/** Every lead this sponsor holds, newest scan first. Both stored shapes are read (`sponsorLeadRow`). */
export async function listSponsorLeads(sponsorId: string): Promise<SponsorLeadRow[]> {
  assertSponsorId(sponsorId);
  const snap = await sponsorRef(sponsorId).collection(SUBCOLLECTIONS.leads).get();
  return leadRowsNewestFirst(snap.docs.map((d) => sponsorLeadRow(d.id, d.data())));
}

/** The booth's export: one sponsor's leads with a column per current question. */
export async function sponsorLeadsExport(
  sponsorId: string,
  timeZone: string,
): Promise<{ csv: string; rows: number }> {
  const [rows, settings] = await Promise.all([listSponsorLeads(sponsorId), getLeadSettings(sponsorId)]);
  return { csv: sponsorLeadsCsv(rows, settings.qualifiers, timeZone), rows: rows.length };
}

/**
 * Whether each staff address has an app account and can scan for this
 * sponsor. One `getUsers` call per hundred addresses. `null` when Auth is not
 * reachable from here (see `authReachable`) or the lookup failed: the screen
 * then shows the list without the column rather than a wrong one.
 */
export async function staffAppAccess(
  sponsorId: string,
  emails: readonly string[],
): Promise<Record<string, StaffAppStatus> | null> {
  const list = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (!list.length) return {};
  if (!authReachable()) return null;
  try {
    db();
    const auth = getAuth();
    const found = new Map<string, { customClaims?: Record<string, unknown> }>();
    for (let i = 0; i < list.length; i += 100) {
      const res = await auth.getUsers(list.slice(i, i + 100).map((email) => ({ email })));
      for (const u of res.users) if (u.email) found.set(u.email.toLowerCase(), u);
    }
    return Object.fromEntries(list.map((e) => [e, staffAppStatus(found.get(e) ?? null, sponsorId)]));
  } catch (err) {
    recordError('sponsor.staffAccess', err);
    return null;
  }
}
