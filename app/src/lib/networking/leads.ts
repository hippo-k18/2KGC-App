import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { collection, deleteField, doc, serverTimestamp, updateDoc } from 'firebase/firestore';

import {
  COLLECTIONS,
  LEAD_NOTE_MAX,
  LEAD_SETTINGS_DOC,
  SUBCOLLECTIONS,
  normaliseLeadAnswers,
  normaliseLeadTags,
  sponsorLeadRow,
  type LeadQualifier,
  type LeadRating,
  type SponsorLeadRow,
} from '@kgc/shared';

import { useAuth } from '@/lib/auth/auth-provider';
import { isDemoConference } from '@/lib/conference/conference';
import { getDb, getFirebaseAuth } from '@/lib/firebase/client';
import { useCollection } from '@/lib/data/use-collection';
import { useDocument } from '@/lib/data/use-document';
import { postApp, type ExportResult } from './contacts';

/**
 * Lead retrieval for booth staff (T563).
 *
 * Who staffs which stand is the team's list on Sponsor Manager
 * (`sponsorContacts`). The website turns it into the `exhibitorStaff` claim
 * (`/api/app/staff/refresh`), which lets the stand's leads be read here. A
 * badge is resolved and a lead created only by the website, because only it
 * can read the registration behind a badge code. Staff then rate, tag, answer
 * and note it straight from the phone, within what `firestore.rules` allows.
 */

export interface StaffSponsor {
  id: string;
  name: string;
  boothLocation?: string;
}

// The stands this person staffs, kept for the session so every screen agrees.
let staffSponsors: StaffSponsor[] = [];
let staffUid: string | null = null;
const subscribers = new Set<() => void>();
const emit = () => subscribers.forEach((fn) => fn());

/**
 * Ask the website which stands this account staffs, and bring the claim in
 * line. Called when Me opens, so somebody the team added this morning has it
 * the next time they look, and refreshes the ID token when the claim moved.
 */
export async function refreshStaff(): Promise<StaffSponsor[]> {
  const user = getFirebaseAuth().currentUser;
  if (!user || isDemoConference()) {
    staffSponsors = [];
    staffUid = null;
    emit();
    return [];
  }
  if (staffUid !== user.uid) {
    staffSponsors = [];
    staffUid = user.uid;
    emit();
  }
  let changed = false;
  let next: StaffSponsor[] = staffSponsors;
  const result = await postApp('/api/app/staff/refresh', {}, (b) => {
    changed = b.changed === true;
    next = Array.isArray(b.sponsors)
      ? (b.sponsors as StaffSponsor[]).filter((s) => s && typeof s.id === 'string' && typeof s.name === 'string')
      : [];
    return 'ok';
  });
  if (!result.ok) return staffSponsors;
  if (changed) await user.getIdToken(true).catch(() => undefined);
  staffSponsors = next;
  emit();
  return next;
}

/** The stands this person scans for. Empty for almost everybody. */
export function useStaffSponsors(): StaffSponsor[] {
  const { user } = useAuth();
  const list = useSyncExternalStore(
    (fn) => {
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },
    () => staffSponsors,
  );
  return user && staffUid === user.uid ? list : [];
}

/** Refresh once per mount, for the screens that show the Lead retrieval row. */
export function useRefreshStaffOnMount(): void {
  const { user } = useAuth();
  useEffect(() => {
    if (user) void refreshStaff();
  }, [user]);
}

/** The stand's shared lead list, newest first. */
export function useStandLeads(sponsorId: string | undefined) {
  return useCollection<SponsorLeadRow>(
    () =>
      sponsorId ? collection(getDb(), COLLECTIONS.sponsors, sponsorId, SUBCOLLECTIONS.leads) : null,
    [sponsorId],
    (id, d) => sponsorLeadRow(id, d),
    (a, b) => (b.scannedAtMs ?? 0) - (a.scannedAtMs ?? 0),
  );
}

export interface LeadSettings {
  qualifiers: LeadQualifier[];
  tags: string[];
}

/** The sponsor's qualifier questions and suggested tags, set on the dashboard. */
export function useLeadSettings(sponsorId: string | undefined): LeadSettings {
  const { data } = useDocument<LeadSettings>(
    () =>
      sponsorId
        ? doc(getDb(), COLLECTIONS.sponsors, sponsorId, SUBCOLLECTIONS.leadSettings, LEAD_SETTINGS_DOC)
        : null,
    [sponsorId],
    (_id, d) => ({
      qualifiers: Array.isArray(d?.qualifiers) ? (d.qualifiers as LeadQualifier[]) : [],
      tags: Array.isArray(d?.tags) ? (d.tags as string[]).filter((t) => typeof t === 'string') : [],
    }),
  );
  return data ?? { qualifiers: [], tags: [] };
}

export interface ScannedAttendee {
  registrationId: string;
  name: string;
  /**
   * Only once the attendee has agreed (a rescan of a saved lead). Before that
   * the website sends `emailHint` instead, so the stand never sees the address
   * of somebody who says no (T595).
   */
  email?: string;
  /** `j•••@example.com`: enough for the attendee to see which address. */
  emailHint?: string;
  company?: string;
  title?: string;
}

export type LeadScan =
  | { outcome: 'found'; attendee: ScannedAttendee; wording: string }
  | { outcome: 'already'; attendee: ScannedAttendee }
  | { outcome: 'refused'; message: string };

const SCAN_MESSAGES: Record<string, string> = {
  unknown: 'No badge matches that code.',
  'not-active': 'That ticket is not active. Send them to the registration desk.',
  unreadable: 'That is not a badge. Scan the QR on their badge or in their app.',
  'not-staff': 'You are not on the staff list for this stand. Ask the organizers to add you.',
  'rate-limited': 'Too many scans in a short time. Wait a few minutes, then try again.',
};

/** Resolve a badge without saving anything: who it is, and what they will agree to share. */
export async function scanLeadBadge(sponsorId: string, code: string): Promise<LeadScan> {
  let body: Record<string, unknown> = {};
  const result = await postApp('/api/app/leads/scan', { sponsorId, code }, (b) => {
    body = b;
    return b.outcome === 'found' || b.outcome === 'already' ? 'ok' : null;
  });
  if (result.ok) {
    const attendee = body.attendee as ScannedAttendee;
    return body.outcome === 'found'
      ? { outcome: 'found', attendee, wording: String(body.wording ?? '') }
      : { outcome: 'already', attendee };
  }
  const outcome = typeof body.outcome === 'string' ? body.outcome : '';
  return { outcome: 'refused', message: SCAN_MESSAGES[outcome] ?? result.message };
}

/** The attendee agreed: the website re-reads the badge and stores the lead with the wording they saw. */
export async function saveLead(
  sponsorId: string,
  code: string,
): Promise<{ ok: true; registrationId: string; already: boolean } | { ok: false; message: string }> {
  let body: Record<string, unknown> = {};
  const result = await postApp('/api/app/leads/save', { sponsorId, code }, (b) => {
    body = b;
    return b.outcome === 'saved' || b.outcome === 'already' ? 'ok' : null;
  });
  if (result.ok && typeof body.registrationId === 'string') {
    return { ok: true, registrationId: body.registrationId, already: body.outcome === 'already' };
  }
  const outcome = typeof body.outcome === 'string' ? body.outcome : '';
  return { ok: false, message: SCAN_MESSAGES[outcome] ?? result.message };
}

export interface LeadEdit {
  rating: LeadRating | null;
  tags: string[];
  note: string;
  answers: Record<string, string>;
}

/**
 * Save how the staffer rates a lead. Every field is named on every write, and
 * an emptied one is deleted rather than left as it was (AGENTS.md gotcha 9).
 */
export function useUpdateLead(sponsorId: string | undefined) {
  const { user } = useAuth();
  return useCallback(
    async (registrationId: string, edit: LeadEdit, qualifiers: readonly LeadQualifier[]): Promise<boolean> => {
      if (!user || !sponsorId) return false;
      const tags = normaliseLeadTags(edit.tags);
      const answers = normaliseLeadAnswers(edit.answers, qualifiers);
      const note = edit.note.trim().slice(0, LEAD_NOTE_MAX);
      try {
        await updateDoc(doc(getDb(), COLLECTIONS.sponsors, sponsorId, SUBCOLLECTIONS.leads, registrationId), {
          rating: edit.rating ?? deleteField(),
          tags: tags.length ? tags : deleteField(),
          note: note || deleteField(),
          answers: Object.keys(answers).length ? answers : deleteField(),
          updatedAt: serverTimestamp(),
          updatedBy: user.uid,
        });
        return true;
      } catch (e) {
        console.warn('[leads] update failed:', (e as Error).message);
        return false;
      }
    },
    [user, sponsorId],
  );
}

/** Email the stand's list to the staffer's own address as a spreadsheet. */
export function exportLeads(sponsorId: string): Promise<ExportResult> {
  return postApp('/api/app/leads/export', { sponsorId }, (b) =>
    b.outcome === 'sent' ? `Sent to ${String(b.to ?? 'your email')}.` : null,
  );
}
