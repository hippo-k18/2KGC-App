import 'server-only';

import { randomUUID } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import {
  COLLECTIONS,
  EVENT_ID,
  SPONSOR_SELF_ONBOARDING,
  inviteAccess,
  validateSponsorDraft,
  type SponsorDraft,
  type SponsorInviteDoc,
} from '@kgc/shared';
import { readSponsorToken } from '@kgc/scripts/src/lib/sponsor-token';
import { db } from '@/lib/firestore';
import { logoPath, logoProblem, sniffLogoType, type SponsorDraftForm } from '@/lib/sponsor-onboarding-core';

/**
 * A sponsor filling in its own listing, at `/sponsor-onboarding/{token}` (T523).
 *
 * The same shape as the exhibitor lead desk (`exhibitor-leads.ts`) and the
 * speaker portal: the sponsor's people have no account, so the HMAC link is
 * the whole of the authentication, and `sponsorInvites` has no rules match
 * block. Every read and write is the Admin SDK, so nothing underneath this file
 * catches a mistake in it. `tests/sponsors/onboarding-portal.test.ts` is the
 * boundary.
 *
 * ── The rules this file keeps ───────────────────────────────────────────────
 *
 * **Whose invite comes from the token only.** Every function takes the raw
 * token and goes through `openSponsorInvite`, so a revoked or superseded link
 * stops the writes as well as the page, and no form field can name another
 * invite.
 *
 * **Nothing here publishes.** The draft sits on `sponsorInvites/{id}` until a
 * sponsor manager approves it on the dashboard, which copies it to
 * `sponsors/{sponsorId}`. This file never touches `sponsors`,
 * `sponsorContacts`, `tier`, `sponsorId` or `approvedAt`.
 *
 * **The draft is written whole** (AGENTS.md gotcha 9, the nested-map case). A
 * merge of the validated draft would keep a description the sponsor cleared,
 * because the validator leaves the key out. `update({ draft })` replaces the
 * map, and the logo URL, which the form does not carry, is copied over from
 * what is stored.
 */

/** What a link buys, once it has been checked. */
export interface InviteGrant {
  inviteId: string;
  invite: SponsorInviteDoc;
  /** False once approved: the page shows the draft read-only. */
  canEdit: boolean;
}

const invites = () => db().collection(COLLECTIONS.sponsorInvites);

/**
 * T551: while `SPONSOR_SELF_ONBOARDING` is off, no link opens, valid or not.
 * Every entry point below checks this first, so the page is a 404 and the
 * save, logo upload and logo removal all answer `closed` without reading the
 * invite. Nothing stored is touched.
 */
export function selfOnboardingOpen(): boolean {
  return SPONSOR_SELF_ONBOARDING;
}

/** The access check, on an invite already read. */
function access(iat: number, invite: SponsorInviteDoc | null, nowMs = Date.now()) {
  return inviteAccess({ iat, nowMs, eventId: EVENT_ID, invite });
}

/**
 * The one door. Null for a forged, malformed, expired, revoked or superseded
 * link, an invite that does not exist and one from another event, without
 * saying which: telling them apart would answer "is this company still
 * sponsoring?" to anybody holding an old URL.
 */
export async function openSponsorInvite(rawToken: string): Promise<InviteGrant | null> {
  if (!selfOnboardingOpen()) return null;
  const payload = readSponsorToken(rawToken);
  if (!payload) return null;
  const snap = await invites().doc(payload.iid).get();
  const invite = snap.exists ? (snap.data() as SponsorInviteDoc) : null;
  const { opens, canEdit } = access(payload.iat, invite);
  if (!opens || !invite) return null;
  return { inviteId: payload.iid, invite, canEdit };
}

export type SaveOutcome =
  | { outcome: 'saved'; status: SponsorInviteDoc['status'] }
  | { outcome: 'invalid'; fieldErrors: Record<string, string> }
  /** Approved since the page was opened: nothing more can change here. */
  | { outcome: 'locked' }
  /** The link no longer opens. Deliberately not more specific. */
  | { outcome: 'closed' };

/**
 * Save the form as the invite's draft. With `submit`, also hand it to the
 * KGC team (`invited` → `submitted`). A submitted draft stays editable until it
 * is approved, and saving it again leaves it submitted.
 *
 * The access check runs again inside the transaction, so an approval or a
 * revocation that lands while the sponsor is typing wins over the save.
 */
export async function saveSponsorDraft(
  rawToken: string,
  form: SponsorDraftForm,
  opts: { submit: boolean },
): Promise<SaveOutcome> {
  if (!selfOnboardingOpen()) return { outcome: 'closed' };
  const payload = readSponsorToken(rawToken);
  if (!payload) return { outcome: 'closed' };

  const checked = validateSponsorDraft(form);
  if (checked.fieldErrors) return { outcome: 'invalid', fieldErrors: checked.fieldErrors };

  const ref = invites().doc(payload.iid);
  return db().runTransaction(async (tx): Promise<SaveOutcome> => {
    const snap = await tx.get(ref);
    const invite = snap.exists ? (snap.data() as SponsorInviteDoc) : null;
    const { opens, canEdit } = access(payload.iat, invite);
    if (!opens || !invite) return { outcome: 'closed' };
    if (!canEdit) return { outcome: 'locked' };

    const draft: SponsorDraft = {
      ...checked.draft,
      ...(invite.draft?.logoURL ? { logoURL: invite.draft.logoURL } : {}),
    };
    const submitting = opts.submit && invite.status === 'invited';
    const status = submitting ? 'submitted' : invite.status;

    tx.update(ref, {
      draft,
      updatedAt: FieldValue.serverTimestamp(),
      ...(submitting ? { status, submittedAt: FieldValue.serverTimestamp() } : {}),
    });
    return { outcome: 'saved', status };
  });
}

// ---------------------------------------------------------------------------
// The logo
// ---------------------------------------------------------------------------

/**
 * ⚠️ The first Storage writer on www. Until now files entered the project only
 * through the dashboard (`apps/organizer/src/lib/uploads.ts`), and the speaker
 * portal posts its photo there. This one writes from the website, under one
 * folder per invite, with the same checks: the type from the bytes, a size cap
 * and a path chosen here, never from the request. `storage.rules` must keep
 * `sponsorInvites/**` closed to every client; the download token in the URL is
 * the only read path, and it is only ever shown back to the link's holder
 * and to the dashboard.
 */
function storageBucketName(): string {
  const project = process.env.GCLOUD_PROJECT ?? 'kgc-conference-app-and-website';
  return process.env.FIREBASE_STORAGE_BUCKET ?? `${project}.firebasestorage.app`;
}

function storageEmulatorHost(): string | undefined {
  const raw = process.env.FIREBASE_STORAGE_EMULATOR_HOST ?? process.env.STORAGE_EMULATOR_HOST;
  return raw?.replace(/^https?:\/\//, '') || undefined;
}

function bucket() {
  if (process.env.FIRESTORE_EMULATOR_HOST && !storageEmulatorHost()) {
    // Firestore on the emulator and Storage live would write a stranger's
    // logo into the real bucket from a test or a local run.
    throw new Error('Firestore is on the emulator but Storage is not. Set FIREBASE_STORAGE_EMULATOR_HOST.');
  }
  db(); // initialises the Admin app
  return getStorage().bucket(storageBucketName());
}

function downloadUrl(path: string, token: string): string {
  const emulator = storageEmulatorHost();
  const origin = emulator ? `http://${emulator}` : 'https://firebasestorage.googleapis.com';
  return `${origin}/v0/b/${storageBucketName()}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
}

export type LogoOutcome =
  | { outcome: 'saved'; logoURL: string }
  | { outcome: 'rejected'; message: string }
  | { outcome: 'locked' }
  | { outcome: 'closed' };

/** Store the sponsor's logo at `sponsorInvites/{inviteId}/logo.{ext}` and put its URL on the draft. */
export async function uploadSponsorDraftLogo(rawToken: string, file: File): Promise<LogoOutcome> {
  const grant = await openSponsorInvite(rawToken);
  if (!grant) return { outcome: 'closed' };
  if (!grant.canEdit) return { outcome: 'locked' };

  const early = logoProblem(file.size, null);
  if (early) return { outcome: 'rejected', message: early };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const problem = logoProblem(bytes.length, bytes);
  const type = sniffLogoType(bytes);
  if (problem || !type) return { outcome: 'rejected', message: problem ?? 'That file is not an image.' };

  const path = logoPath(grant.inviteId, type);
  const token = randomUUID();
  const b = bucket();
  await b.file(path).save(Buffer.from(bytes), {
    contentType: type,
    resumable: false,
    metadata: {
      // The path is stable, but every upload mints a new token, so the URL changes.
      cacheControl: 'public, max-age=31536000, immutable',
      metadata: { firebaseStorageDownloadTokens: token },
    },
  });
  // A PNG replaced by a JPEG would leave the PNG behind.
  try {
    const [siblings] = await b.getFiles({ prefix: `sponsorInvites/${grant.inviteId}/logo.` });
    await Promise.all(siblings.filter((f) => f.name !== path).map((f) => f.delete({ ignoreNotFound: true })));
  } catch {
    // An orphan costs a few kilobytes; failing the upload for it would be worse.
  }

  const logoURL = downloadUrl(path, token);
  const payload = readSponsorToken(rawToken);
  const ref = invites().doc(grant.inviteId);
  const result = await db().runTransaction(async (tx): Promise<LogoOutcome> => {
    const snap = await tx.get(ref);
    const invite = snap.exists ? (snap.data() as SponsorInviteDoc) : null;
    const { opens, canEdit } = access(payload?.iat ?? 0, invite);
    if (!opens || !invite) return { outcome: 'closed' };
    if (!canEdit) return { outcome: 'locked' };
    tx.update(ref, { 'draft.logoURL': logoURL, updatedAt: FieldValue.serverTimestamp() });
    return { outcome: 'saved', logoURL };
  });
  return result;
}

/** Take the logo off the draft and delete the file. */
export async function removeSponsorDraftLogo(rawToken: string): Promise<LogoOutcome | { outcome: 'removed' }> {
  if (!selfOnboardingOpen()) return { outcome: 'closed' };
  const payload = readSponsorToken(rawToken);
  if (!payload) return { outcome: 'closed' };
  const ref = invites().doc(payload.iid);
  const result = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const invite = snap.exists ? (snap.data() as SponsorInviteDoc) : null;
    const { opens, canEdit } = access(payload.iat, invite);
    if (!opens || !invite) return { outcome: 'closed' as const };
    if (!canEdit) return { outcome: 'locked' as const };
    tx.update(ref, { 'draft.logoURL': FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() });
    return { outcome: 'removed' as const };
  });
  if (result.outcome === 'removed') {
    try {
      await bucket().deleteFiles({ prefix: `sponsorInvites/${payload.iid}/logo.` });
    } catch {
      // See the sweep in `uploadSponsorDraftLogo`.
    }
  }
  return result;
}
