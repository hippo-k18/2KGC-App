import 'server-only';

import { randomBytes } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import {
  COLLECTIONS,
  EVENT_ID,
  SPONSOR_INVITE_TTL_MS,
  SPONSOR_SELF_ONBOARDING,
  onboardingStatusOf,
  selfOnboardingRefusal,
  publicSiteOrigin,
  staffEmailsOf,
  type SessionDoc,
  type SponsorContactsDoc,
  type SponsorDoc,
  type SponsorInviteDoc,
  type SponsorOnboardingStatus,
  type WithId,
} from '@kgc/shared';
import { mintSponsorToken } from '@kgc/scripts/src/lib/sponsor-token';
import { sendOutcomeMessage, sendSponsorOnboardingLink } from '@kgc/scripts/src/lib/email';
import { syncStaffClaim } from '@kgc/scripts/src/lib/staff-claims';
import { appendAudit } from './audit';
import { recordError } from './errors';
import { db } from './firestore';
import { isDocId } from './team-core';
import { copyStoredImage } from './uploads';

/**
 * The sponsor area's writes (T523), apart from the form save that already
 * lives in `sponsor-manager/actions.ts`.
 *
 * Every function takes the actor and appends an audit row, so the server
 * actions stay thin and `tests/sponsors/organizer-*.test.ts` can run the real
 * writes on the emulator without a signed-in cookie. The role check is the
 * action's `requireOrganizer()`, which for a sponsor manager admits only
 * actions imported by Sponsor Center screens (`canRunAction` in `team-core.ts`).
 *
 * ── What a sponsor manager writes outside `sponsors` ─────────────────────────
 *
 * Three narrow things and no others: `sessions/{id}.sponsorId` (linking a
 * session, one field, nothing else on the session), `announcements` with a
 * `sponsorId` (a sponsor message, never pushed from here), and the two
 * server-only sponsor collections `sponsorContacts` and `sponsorInvites`.
 */

export class SponsorAdminError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SponsorAdminError';
  }
}

const sponsors = () => db().collection(COLLECTIONS.sponsors);
const invites = () => db().collection(COLLECTIONS.sponsorInvites);
const contacts = () => db().collection(COLLECTIONS.sponsorContacts);

/**
 * T551: every onboarding write starts here. While `SPONSOR_SELF_ONBOARDING` is
 * off, inviting, a new link, "Email it", stopping a link and approving a draft
 * all throw, so a stale page or a hand-made request cannot reach them either.
 */
export function assertSelfOnboarding(): void {
  const refusal = selfOnboardingRefusal(SPONSOR_SELF_ONBOARDING);
  if (refusal) throw new SponsorAdminError(refusal);
}

function assertId(id: string, what: string): void {
  if (!isDocId(id)) throw new SponsorAdminError(`That is not a usable ${what} id.`);
}

const millis = (t: unknown): number => {
  const v = t as { toMillis?: () => number } | undefined;
  return typeof v?.toMillis === 'function' ? v.toMillis() : 0;
};

export function onboardingLink(token: string): string {
  return `${publicSiteOrigin()}/sponsor-onboarding/${token}`;
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export interface InviteRow {
  id: string;
  sponsorId: string;
  companyName: string;
  tier: string;
  status: SponsorOnboardingStatus;
  invitedAtMs: number;
  invitedBy: string;
  expiresAt: number;
  submittedAtMs: number;
  approvedAtMs: number;
  approvedBy?: string;
  emailedTo?: string;
  draft: SponsorInviteDoc['draft'];
}

export async function listInvites(): Promise<InviteRow[]> {
  const snap = await invites().where('eventId', '==', EVENT_ID).get();
  return snap.docs
    .map((d) => {
      const v = d.data() as SponsorInviteDoc;
      return {
        id: d.id,
        sponsorId: v.sponsorId,
        companyName: v.companyName,
        tier: v.tier,
        status: v.status,
        invitedAtMs: millis(v.invitedAt),
        invitedBy: v.invitedBy,
        expiresAt: v.expiresAt,
        submittedAtMs: millis(v.submittedAt),
        approvedAtMs: millis(v.approvedAt),
        approvedBy: v.approvedBy,
        emailedTo: v.emailedTo,
        draft: v.draft ?? { name: v.companyName },
      };
    })
    .sort((a, b) => b.invitedAtMs - a.invitedAtMs);
}

/** Sponsor id → the status its row shows. */
export function onboardingBySponsor(rows: readonly InviteRow[]): Map<string, SponsorOnboardingStatus | 'none'> {
  const grouped = new Map<string, InviteRow[]>();
  for (const r of rows) grouped.set(r.sponsorId, [...(grouped.get(r.sponsorId) ?? []), r]);
  return new Map([...grouped].map(([id, list]) => [id, onboardingStatusOf(list)]));
}

export async function getSponsorContacts(sponsorId: string): Promise<SponsorContactsDoc | null> {
  assertId(sponsorId, 'sponsor');
  const snap = await contacts().doc(sponsorId).get();
  return snap.exists ? (snap.data() as SponsorContactsDoc) : null;
}

/** Sessions on the event, for the pickers: id, title, when, and which sponsor holds it. */
export async function listSessionChoices(): Promise<
  { id: string; title: string; when: string; sponsorId?: string }[]
> {
  const snap = await db().collection(COLLECTIONS.sessions).where('eventId', '==', EVENT_ID).get();
  return snap.docs
    .map((d) => {
      const s = d.data() as SessionDoc;
      return { s, id: d.id };
    })
    .filter(({ s }) => !s.deletedAt && s.status !== 'cancelled')
    .map(({ s, id }) => ({
      id,
      title: s.title,
      when: (s.startsAtLocal ?? '').replace('T', ' '),
      ...(s.sponsorId ? { sponsorId: s.sponsorId } : {}),
    }))
    .sort((a, b) => a.when.localeCompare(b.when) || a.title.localeCompare(b.title));
}

// ---------------------------------------------------------------------------
// Archive, staff, sessions, messages
// ---------------------------------------------------------------------------

export async function setSponsorArchived(actor: string, sponsorId: string, archived: boolean): Promise<void> {
  assertId(sponsorId, 'sponsor');
  const ref = sponsors().doc(sponsorId);
  const snap = await ref.get();
  if (!snap.exists) throw new SponsorAdminError('That sponsor is no longer on the list.');
  const before = snap.data() as SponsorDoc;
  await ref.update({
    archivedAt: archived ? FieldValue.serverTimestamp() : FieldValue.delete(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  await appendAudit({
    actor,
    action: archived ? 'sponsor.archive' : 'sponsor.restore',
    targetPath: `${COLLECTIONS.sponsors}/${sponsorId}`,
    targetId: sponsorId,
    before: { archived: Boolean(before.archivedAt) },
    after: { archived },
  });
  // Archive takes the stand out of every staff member's claim; restore puts it back.
  const staff = (await contacts().doc(sponsorId).get()).data() as SponsorContactsDoc | undefined;
  await syncStaffClaims(staffEmailsOf(staff?.staff ?? []));
}

// ---------------------------------------------------------------------------
// The app's `exhibitorStaff` claim (T563)
// ---------------------------------------------------------------------------

export interface StaffClaimSync {
  /** Addresses checked. */
  checked: number;
  /** Accounts whose claim was rewritten. */
  changed: number;
  /** Addresses that could not be synced. Logged; the save they followed still stands. */
  failed: number;
  /** Auth could not be reached safely, so nothing was checked. See `authReachable`. */
  skipped: boolean;
}

/**
 * Whether Admin Auth points at the same world as Firestore.
 *
 * With Firestore on the emulator and no `FIREBASE_AUTH_EMULATOR_HOST`, Auth
 * would go to the real project on whatever credentials the laptop holds, and a
 * local staff list would rewrite somebody's live claim. So that pairing syncs
 * nothing.
 */
export function authReachable(): boolean {
  return !(process.env.FIRESTORE_EMULATOR_HOST && !process.env.FIREBASE_AUTH_EMULATOR_HOST);
}

/**
 * Brings each address's claim in line with the staff lists, through the same
 * `syncStaffClaim` the website's refresh uses. Never throws: a slow Auth must
 * not turn a saved staff list into a failed save.
 */
export async function syncStaffClaims(emails: readonly string[]): Promise<StaffClaimSync> {
  const list = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (!list.length) return { checked: 0, changed: 0, failed: 0, skipped: false };
  if (!authReachable()) return { checked: 0, changed: 0, failed: 0, skipped: true };
  const store = db(); // Initialises the default app before `getAuth()` reads it.
  const auth = getAuth();
  let changed = 0;
  let failed = 0;
  for (const email of list) {
    try {
      if ((await syncStaffClaim(store, auth, { email })).changed) changed += 1;
    } catch (err) {
      failed += 1;
      recordError('sponsor.staffClaim', err);
    }
  }
  return { checked: list.length, changed, failed, skipped: false };
}

/**
 * Replaces the whole staff list (a list, not a map: gotcha 9 does not bite).
 *
 * T551: also the booth needs and the talk title, the two things only the
 * onboarding form used to collect. Pass `extras` to write them; an empty string
 * deletes the field. Leave `extras` out and both stay as they are.
 */
export async function saveSponsorContacts(
  actor: string,
  sponsorId: string,
  staff: SponsorContactsDoc['staff'],
  extras?: { boothNeeds: string; sessionTitle: string },
): Promise<{ changed: boolean; claims: StaffClaimSync }> {
  assertId(sponsorId, 'sponsor');
  const ref = contacts().doc(sponsorId);
  const prev = (await ref.get()).data() as SponsorContactsDoc | undefined;
  const beforeList = prev?.staff ?? [];
  const staffChanged = JSON.stringify(beforeList) !== JSON.stringify(staff);
  const extrasChanged =
    extras !== undefined &&
    ((prev?.boothNeeds ?? '') !== extras.boothNeeds || (prev?.sessionTitle ?? '') !== extras.sessionTitle);
  const staffEmails = staffEmailsOf(staff);
  // Lists saved before T563 have no `staffEmails`; a save with no other change still adds it.
  const emailsStale = JSON.stringify(prev?.staffEmails ?? null) !== JSON.stringify(staffEmails);
  // Old ∪ new: added staff get the claim, removed staff lose it. Run on every
  // save, changed or not, so a list saved before T563 is brought up to date.
  const everyone = [...staffEmailsOf(beforeList), ...staffEmails];
  if (!staffChanged && !extrasChanged) {
    // Only the index is behind: fill it in, with no audit row for a list nobody changed.
    if (emailsStale && prev) await ref.update({ staffEmails });
    return { changed: false, claims: await syncStaffClaims(everyone) };
  }
  await ref.set(
    {
      eventId: EVENT_ID,
      sponsorId,
      staff,
      staffEmails,
      ...(extras
        ? {
            boothNeeds: extras.boothNeeds || FieldValue.delete(),
            sessionTitle: extras.sessionTitle || FieldValue.delete(),
          }
        : {}),
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: actor,
    },
    { merge: true },
  );
  await appendAudit({
    actor,
    action: 'sponsor.contacts',
    targetPath: `${COLLECTIONS.sponsorContacts}/${sponsorId}`,
    targetId: sponsorId,
    // Counts and addresses, not names: the audit log is read by every owner.
    before: {
      count: beforeList.length,
      emails: beforeList.map((p) => p.email),
      ...(extrasChanged ? { boothNeeds: prev?.boothNeeds ?? null, sessionTitle: prev?.sessionTitle ?? null } : {}),
    },
    after: {
      count: staff.length,
      emails: staff.map((p) => p.email),
      ...(extrasChanged && extras
        ? { boothNeeds: extras.boothNeeds || null, sessionTitle: extras.sessionTitle || null }
        : {}),
    },
  });
  return { changed: true, claims: await syncStaffClaims(everyone) };
}

/**
 * Makes `sessionIds` exactly the sessions this sponsor sponsors.
 *
 * Writes `sponsorId` and nothing else on each session, so a sponsor manager
 * cannot move a talk, rename it or change its stream from here. A session that
 * another sponsor held moves to this one, and the audit row names the old
 * holder.
 */
export async function setSponsorSessions(
  actor: string,
  sponsorId: string,
  sessionIds: readonly string[],
): Promise<{ added: string[]; removed: string[] }> {
  assertId(sponsorId, 'sponsor');
  for (const id of sessionIds) assertId(id, 'session');
  if (!(await sponsors().doc(sponsorId).get()).exists) {
    throw new SponsorAdminError('That sponsor is no longer on the list.');
  }
  const sessions = db().collection(COLLECTIONS.sessions);
  const held = await sessions.where('eventId', '==', EVENT_ID).where('sponsorId', '==', sponsorId).get();
  const want = new Set(sessionIds);
  const removed = held.docs.filter((d) => !want.has(d.id)).map((d) => d.id);
  const heldIds = new Set(held.docs.map((d) => d.id));
  const added: string[] = [];
  const movedFrom: Record<string, string> = {};

  const batch = db().batch();
  for (const id of removed) batch.update(sessions.doc(id), { sponsorId: FieldValue.delete() });
  for (const id of want) {
    if (heldIds.has(id)) continue;
    const snap = await sessions.doc(id).get();
    if (!snap.exists || (snap.data() as SessionDoc).eventId !== EVENT_ID) {
      throw new SponsorAdminError('One of those sessions is no longer on the agenda. Reload and try again.');
    }
    const other = (snap.data() as SessionDoc).sponsorId;
    if (other) movedFrom[id] = other;
    batch.update(sessions.doc(id), { sponsorId });
    added.push(id);
  }
  if (!added.length && !removed.length) return { added, removed };
  await batch.commit();
  await appendAudit({
    actor,
    action: 'sponsor.sessions',
    targetPath: `${COLLECTIONS.sponsors}/${sponsorId}`,
    targetId: sponsorId,
    before: { sessions: [...heldIds].sort(), ...(Object.keys(movedFrom).length ? { movedFrom } : {}) },
    after: { sessions: [...want].sort() },
  });
  return { added, removed };
}

/** The Session Manager's picker: one session, one sponsor or none. */
export async function setSessionSponsor(actor: string, sessionId: string, sponsorId: string | null): Promise<boolean> {
  assertId(sessionId, 'session');
  if (sponsorId !== null) {
    assertId(sponsorId, 'sponsor');
    if (!(await sponsors().doc(sponsorId).get()).exists) {
      throw new SponsorAdminError('That sponsor is no longer on the list.');
    }
  }
  const ref = db().collection(COLLECTIONS.sessions).doc(sessionId);
  const snap = await ref.get();
  if (!snap.exists) throw new SponsorAdminError('That session is no longer on the agenda.');
  const before = (snap.data() as SessionDoc).sponsorId ?? null;
  if (before === sponsorId) return false;
  await ref.update({ sponsorId: sponsorId ?? FieldValue.delete() });
  await appendAudit({
    actor,
    action: 'session.sponsor',
    targetPath: `${COLLECTIONS.sessions}/${sessionId}`,
    targetId: sessionId,
    before: { sponsorId: before },
    after: { sponsorId },
  });
  return true;
}

/**
 * A sponsor message: an announcement with `sponsorId`. The app shows it as an
 * in-app banner with the sponsor's logo, and in the announcements list. Never
 * pushed from here; push stays a decision for Announcements, which has the
 * confirmation and the cooldown.
 */
export async function postSponsorMessage(
  actor: string,
  sponsorId: string,
  title: string,
  body: string,
): Promise<string> {
  assertId(sponsorId, 'sponsor');
  const t = title.trim();
  const b = body.trim();
  if (t.length < 2 || t.length > 120) throw new SponsorAdminError('Give the message a title under 120 characters.');
  if (b.length < 2 || b.length > 1000) throw new SponsorAdminError('Write the message, under 1,000 characters.');
  const snap = await sponsors().doc(sponsorId).get();
  if (!snap.exists) throw new SponsorAdminError('That sponsor is no longer on the list.');
  const s = snap.data() as SponsorDoc;
  if (s.archivedAt || s.hidden) {
    throw new SponsorAdminError('This sponsor is not shown in the app, so a message from them would open nothing.');
  }
  const now = FieldValue.serverTimestamp();
  const ref = await db().collection(COLLECTIONS.announcements).add({
    eventId: EVENT_ID,
    title: t,
    body: b,
    authorId: actor,
    push: false,
    sponsorId,
    createdAt: now,
    updatedAt: now,
  });
  await appendAudit({
    actor,
    action: 'sponsor.message',
    targetPath: `${COLLECTIONS.announcements}/${ref.id}`,
    targetId: ref.id,
    before: {},
    after: { sponsorId, title: t },
  });
  return ref.id;
}

// ---------------------------------------------------------------------------
// Onboarding invites
// ---------------------------------------------------------------------------

/**
 * Makes an onboarding link. For an existing sponsor pass its id; for a new
 * company pass the id an approval will create (the caller slugs the name and
 * checks it is free). The tier is the sponsor manager's, never the sponsor's.
 */
export async function createSponsorInvite(
  actor: string,
  input: { sponsorId: string; companyName: string; tier: string },
  nowMs: number = Date.now(),
): Promise<{ inviteId: string; link: string; token: string }> {
  assertSelfOnboarding();
  assertId(input.sponsorId, 'sponsor');
  const companyName = input.companyName.trim();
  if (companyName.length < 2) throw new SponsorAdminError('Enter the company name.');
  if (!input.tier) throw new SponsorAdminError('Choose a tier.');
  const inviteId = `inv_${randomBytes(12).toString('base64url').replace(/[^A-Za-z0-9_-]/g, '')}`;
  const now = Timestamp.fromMillis(nowMs);
  const doc: SponsorInviteDoc = {
    eventId: EVENT_ID,
    sponsorId: input.sponsorId,
    companyName,
    tier: input.tier,
    status: 'invited',
    draft: { name: companyName },
    expiresAt: nowMs + SPONSOR_INVITE_TTL_MS,
    linksValidFrom: nowMs,
    invitedAt: now,
    invitedBy: actor,
    updatedAt: now,
  };
  // Prefill from the live sponsor, so a sponsor that already exists edits what
  // is shown today rather than starting from a blank form.
  const existing = await sponsors().doc(input.sponsorId).get();
  if (existing.exists) {
    const s = existing.data() as SponsorDoc;
    const c = (await contacts().doc(input.sponsorId).get()).data() as SponsorContactsDoc | undefined;
    doc.draft = {
      name: s.name,
      ...(s.description ? { description: s.description } : {}),
      ...(s.website ? { website: s.website } : {}),
      links: s.links ?? [],
      ...(s.logoURL ? { logoURL: s.logoURL } : {}),
      wantsBooth: s.exhibitor ?? Boolean(s.boothLocation),
      staff: c?.staff ?? [],
    };
  }
  await invites().doc(inviteId).create(doc);
  const token = mintSponsorToken(inviteId, nowMs);
  await appendAudit({
    actor,
    action: 'sponsorInvite.create',
    targetPath: `${COLLECTIONS.sponsorInvites}/${inviteId}`,
    targetId: inviteId,
    subject: companyName,
    before: {},
    after: { sponsorId: input.sponsorId, tier: input.tier, expiresAt: doc.expiresAt },
  });
  return { inviteId, link: onboardingLink(token), token };
}

async function readInvite(inviteId: string): Promise<SponsorInviteDoc> {
  assertId(inviteId, 'invite');
  const snap = await invites().doc(inviteId).get();
  if (!snap.exists) throw new SponsorAdminError('That onboarding link is no longer on the list.');
  const v = snap.data() as SponsorInviteDoc;
  if (v.eventId !== EVENT_ID) throw new SponsorAdminError('That onboarding link belongs to another event.');
  return v;
}

/**
 * A fresh link for the same invite. Older links stop (`linksValidFrom`) and
 * the expiry restarts, because "Copy link" is what somebody presses when the
 * sponsor says the old one does not work.
 */
export async function newInviteLink(
  actor: string,
  inviteId: string,
  nowMs: number = Date.now(),
): Promise<{ link: string; token: string }> {
  assertSelfOnboarding();
  const v = await readInvite(inviteId);
  if (v.status === 'revoked') throw new SponsorAdminError('This link was stopped. Make a new invite instead.');
  await invites().doc(inviteId).update({
    linksValidFrom: nowMs,
    expiresAt: nowMs + SPONSOR_INVITE_TTL_MS,
    updatedAt: Timestamp.fromMillis(nowMs),
  });
  await appendAudit({
    actor,
    action: 'sponsorInvite.newLink',
    targetPath: `${COLLECTIONS.sponsorInvites}/${inviteId}`,
    targetId: inviteId,
    subject: v.companyName,
    before: { expiresAt: v.expiresAt },
    after: { expiresAt: nowMs + SPONSOR_INVITE_TTL_MS },
  });
  const token = mintSponsorToken(inviteId, nowMs);
  return { link: onboardingLink(token), token };
}

export async function revokeInvite(actor: string, inviteId: string): Promise<void> {
  assertSelfOnboarding();
  const v = await readInvite(inviteId);
  if (v.status === 'approved') throw new SponsorAdminError('This form is already approved. Edit the sponsor instead.');
  if (v.status === 'revoked') return;
  await invites().doc(inviteId).update({ status: 'revoked', updatedAt: FieldValue.serverTimestamp() });
  await appendAudit({
    actor,
    action: 'sponsorInvite.revoke',
    targetPath: `${COLLECTIONS.sponsorInvites}/${inviteId}`,
    targetId: inviteId,
    subject: v.companyName,
    before: { status: v.status },
    after: { status: 'revoked' },
  });
}

/**
 * "Email it": mints a fresh link and sends it through the shared Resend helper.
 * Only ever called by a person pressing the button; nothing sends on invite.
 */
export async function emailInvite(
  actor: string,
  inviteId: string,
  to: string,
  contactName?: string,
): Promise<{ sent: boolean; detail: string }> {
  assertSelfOnboarding();
  const address = to.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new SponsorAdminError('That email address is not valid.');
  const v = await readInvite(inviteId);
  const { link } = await newInviteLink(actor, inviteId);
  const outcome = await sendSponsorOnboardingLink(db(), {
    to: address,
    companyName: v.companyName,
    contactName,
    link,
    expiresLabel: '30 days',
    actor,
  });
  const sent = outcome === 'sent';
  if (sent) {
    await invites().doc(inviteId).update({ emailedTo: address, emailedAt: FieldValue.serverTimestamp() });
  }
  await appendAudit({
    actor,
    action: 'sponsorInvite.send',
    targetPath: `${COLLECTIONS.sponsorInvites}/${inviteId}`,
    targetId: inviteId,
    subject: v.companyName,
    before: {},
    after: { to: address, outcome },
  });
  const detail = sendOutcomeMessage({
    outcome,
    to: address,
    sent: `Emailed a new link to ${address}. Older links have stopped.`,
    fallback: 'Copy the link instead and send it yourself.',
  });
  return { sent, detail };
}

/**
 * Publishes a submitted form: the one step that puts what a sponsor typed in
 * front of attendees.
 *
 * Copies the draft to `sponsors/{sponsorId}` (name, description, website,
 * links, logo, and the exhibitor flag only when the sponsor manager has not
 * set it), the staff and requests to `sponsorContacts/{sponsorId}`, and copies
 * the logo file into the sponsor's own folder. The tier is the invite's, set
 * by the sponsor manager. A hidden or archived sponsor stays so: approving a
 * form does not overrule a decision to keep a sponsor off the app.
 */
export async function approveInvite(actor: string, inviteId: string): Promise<{ sponsorId: string; created: boolean }> {
  assertSelfOnboarding();
  const v = await readInvite(inviteId);
  if (v.status === 'approved') throw new SponsorAdminError('This form is already approved.');
  if (v.status === 'revoked') throw new SponsorAdminError('This link was stopped, so there is nothing to approve.');
  if (v.status !== 'submitted') throw new SponsorAdminError('The sponsor has not submitted the form yet.');
  const d = v.draft;
  if (!d?.name || d.name.trim().length < 2) throw new SponsorAdminError('The form has no company name.');

  const ref = sponsors().doc(v.sponsorId);
  const existingSnap = await ref.get();
  const existing = existingSnap.exists ? (existingSnap.data() as SponsorDoc) : null;

  let logoURL: string | undefined;
  if (d.logoURL) {
    const copied = await copyStoredImage(
      { folder: `${COLLECTIONS.sponsorInvites}/${inviteId}`, name: 'logo' },
      { folder: `${COLLECTIONS.sponsors}/${v.sponsorId}`, name: 'logo' },
    );
    // A draft that kept the live logo (prefilled, never replaced) has no file
    // of its own: keep the URL it already shows.
    logoURL = copied?.url ?? (existing?.logoURL === d.logoURL ? d.logoURL : undefined);
  }

  const now = FieldValue.serverTimestamp();
  await ref.set(
    {
      eventId: EVENT_ID,
      name: d.name.trim(),
      tier: v.tier,
      description: d.description || FieldValue.delete(),
      website: d.website || FieldValue.delete(),
      links: d.links ?? [],
      ...(logoURL ? { logoURL } : {}),
      ...(typeof existing?.exhibitor === 'boolean' ? {} : { exhibitor: Boolean(d.wantsBooth) }),
      ...(existing ? {} : { createdAt: now }),
      updatedAt: now,
    },
    { merge: true },
  );
  await contacts().doc(v.sponsorId).set({
    eventId: EVENT_ID,
    sponsorId: v.sponsorId,
    staff: d.staff ?? [],
    ...(d.wantsBooth && d.boothNeeds ? { boothNeeds: d.boothNeeds } : {}),
    ...(d.sessionTitle ? { sessionTitle: d.sessionTitle } : {}),
    updatedAt: now,
    updatedBy: actor,
  });
  await invites().doc(inviteId).update({ status: 'approved', approvedAt: now, approvedBy: actor, updatedAt: now });
  await appendAudit({
    actor,
    action: 'sponsorInvite.approve',
    targetPath: `${COLLECTIONS.sponsors}/${v.sponsorId}`,
    targetId: v.sponsorId,
    subject: d.name,
    before: existing ? { name: existing.name, tier: existing.tier, logoURL: existing.logoURL ?? null } : {},
    after: { name: d.name, tier: v.tier, logoURL: logoURL ?? existing?.logoURL ?? null, inviteId },
  });
  return { sponsorId: v.sponsorId, created: !existing };
}

export type { WithId };
