import 'server-only';

import { createHash, randomBytes } from 'node:crypto';
import { checkCode, googleAttemptAllowed, issueCode, lookupAllowed } from './access-code';
import {
  GOOGLE_NONCE_COOKIE,
  GOOGLE_NONCE_TTL_MS,
  dashboardGoogleClientIds,
  decideGoogleSignIn,
  mintGoogleNonce,
  readGoogleNonce,
  usedNonceId,
} from './google-signin-core';
import { appendAudit } from './audit';
import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { COLLECTIONS, type KioskStationDoc, type TeamRole } from '@kgc/shared';
import { db } from './firestore';
import { submissionsInScope } from './cfp-scope';
import { endMemberSessions, findMember, stampSignIn } from './team';
import {
  canExport,
  canMoveTrack,
  canOpen,
  canRunAction,
  cfpScope,
  homeFor,
  type CfpScope,
} from './team-core';
import { KIOSK_COOKIE, decodeKioskCookie, encodeKioskCookie, newKioskKey, openSession, sealSession } from './kiosk-core';
import { FieldValue } from 'firebase-admin/firestore';
import {
  SESSION_COOKIE,
  cookieOptions,
  decodeSession,
  encodeSession,
  judgeSession,
  newSession,
  type ConsoleSession,
} from './session-core';

/**
 * Console auth: an address, then a six-digit code emailed to it.
 *
 * ── Who gets in ─────────────────────────────────────────────────────────────
 *
 * Owners are the addresses in `CONSOLE_ALLOWLIST` (since 2026-09-26 the two
 * owner addresses, and nobody else), and they can do everything. Beside them
 * sits `teamMembers` in Firestore (`lib/team.ts`): people an owner added on
 * Attendees › Admin Settings, each with roles that limit what they can open.
 * Anyone else is told "Email not recognised" and no code is sent.
 *
 * Until 2026-09-26 this was an email plus a shared passphrase, with members on
 * passphrases of their own set through a one-time link. The owner replaced it
 * with codes, the same scheme as the blog editor. What that changes:
 *
 *  - **Each person proves they hold their own inbox**, so the audit actor is
 *    somebody who could actually sign in as that address, owners included.
 *  - **Nothing to leak or rotate.** There is no shared secret any more;
 *    `CONSOLE_PASSPHRASE` is ignored.
 *  - **The inbox is now the whole boundary.** Whoever controls an owner's
 *    email controls the dashboard, and the Admin SDK behind it bypasses
 *    `firestore.rules`.
 *
 * Removing an address from the allowlist, or a member from the team, ends that
 * person's live session on their next request: `accessFor()` re-checks both
 * every time rather than trusting the cookie. That is what makes the 30-day
 * "Keep me signed in" session of T312 safe to offer (`session-core.ts`).
 *
 * **Roles are enforced in one place, `requireOrganizer()`**, from the path the
 * request was made to — see `team-core.ts` for why the path, and for the map.
 * No page or action carries a role check of its own and none should grow one.
 */

const COOKIE = SESSION_COOKIE;

export type { ConsoleSession };

/** Who is asking, and what they hold. An allowlisted address is an owner. */
export interface ConsoleAccess {
  email: string;
  roles: TeamRole[];
  /** A track owner's scope keys (T444, T446). Empty for everyone else. */
  cfpScopes: string[];
}

/**
 * `CONSOLE_ALLOWLIST` — comma-separated identities. Ten users; an env var is
 * the right size.
 *
 * Entries are normally email addresses, but a bare username like `demo` is
 * allowed so a demonstration does not require inventing a mailbox. Nothing
 * downstream parses this value — it is only compared and then recorded as the
 * audit actor — so the two forms cost nothing to support.
 */
export function allowlist(): string[] {
  return (process.env.CONSOLE_ALLOWLIST ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function isAllowed(email: string): boolean {
  return allowlist().includes(email.trim().toLowerCase());
}

function secret(): string {
  const s = process.env.CONSOLE_SESSION_SECRET;
  if (!s || s.length < 16) {
    throw new Error(
      'CONSOLE_SESSION_SECRET is missing or too short. Set at least 16 characters in ' +
        'apps/organizer/.env.local. It signs the session cookie, and an unsigned cookie ' +
        'is a text field that says "I am an organizer".',
    );
  }
  return s;
}

const decode = (token: string | undefined) => decodeSession(secret(), token, Date.now());

/**
 * What a signed cookie is worth right now.
 *
 * Re-checked on every request, not just at sign-in: removing someone from the
 * env var, or from the team, must lock them out of a live session too. For a
 * member that is one document read by id, and `cache()` keeps it to one per
 * request however many times the layout, the page and an action ask.
 */
const accessFor = cache(async (token: string | undefined): Promise<ConsoleAccess | null> => {
  const session = decode(token);
  if (!session) return null;
  // Owners carry an epoch too (T263): "Sign out on all devices" rotates it and ends every
  // copy of the cookie. For a member, a changed epoch does the same.
  if (isAllowed(session.email)) {
    return judgeSession(session, { owner: true, epoch: await ownerEpoch(session.email) });
  }
  return judgeSession(session, { owner: false, member: await findMember(session.email) });
});

const ownerRef = (email: string) =>
  db()
    .collection(COLLECTIONS.ownerSessions)
    .doc(createHash('sha256').update(email.trim().toLowerCase()).digest('hex'));

/** The owner's current session epoch, made on first use. */
async function ownerEpoch(email: string, mint = false): Promise<string | undefined> {
  const ref = ownerRef(email);
  const current = (await ref.get()).data()?.epoch as string | undefined;
  if (current || !mint) return current;
  const epoch = randomBytes(16).toString('hex');
  await ref.set({ epoch, updatedAt: new Date() }, { merge: true });
  return epoch;
}

const NOT_RECOGNISED = 'Email not recognised. Ask a KGC organizer to add you.';
const TOO_MANY = 'Too many codes asked for. Wait a while, then try again.';
const LOCKED = 'Too many wrong codes. Wait 15 minutes, then ask for a new code.';

/** May this address sign in? An owner in the allowlist, or a team member not removed. */
async function mayEnter(email: string): Promise<boolean> {
  if (isAllowed(email)) return true;
  const member = await findMember(email);
  return Boolean(member && member.roles.length > 0);
}

async function startSession(session: ConsoleSession): Promise<void> {
  const jar = await cookies();
  jar.set(COOKIE, encodeSession(secret(), session), cookieOptions(session, Date.now()));
}

/**
 * Step one of signing in: mail a six-digit code, or say plainly that the
 * address has no access.
 *
 * ── Changed 2026-09-26, at the owner's request ──────────────────────────────
 *
 * This was an email and a shared passphrase, and a wrong address got the same
 * answer as a wrong passphrase so the form could not be used to learn who the
 * organizers are. The owner chose codes, the same as the blog editor, and a
 * plain "Email not recognised" over that secrecy. What a code gives that the
 * shared secret did not: each person proves they hold their own inbox, so the
 * audit actor is somebody who could actually sign in as that address.
 */
export async function requestSignInCode(raw: string): Promise<{ ok: true; email: string } | { ok: false; error: string }> {
  const email = raw.trim().toLowerCase();
  if (!/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(email)) return { ok: false, error: 'Enter your email address.' };
  if (!(await lookupAllowed())) return { ok: false, error: TOO_MANY };
  if (!(await mayEnter(email))) return { ok: false, error: NOT_RECOGNISED };
  const issued = await issueCode(email, 'signin');
  if (issued === 'limited') return { ok: false, error: TOO_MANY };
  if (issued === 'failed') {
    return { ok: false, error: 'The email with your code could not be sent. Try again in a minute.' };
  }
  return { ok: true, email };
}

/**
 * Step two: check the code and open a session. Returns the screen to land on.
 * `keep` is the "Keep me signed in on this device" box (T312).
 */
export async function signInWithCode(
  raw: string,
  code: string,
  keep = false,
): Promise<{ ok: true; home: string } | { ok: false; error: string }> {
  const email = raw.trim().toLowerCase();
  const checked = await checkCode(email, 'signin', code);
  if (checked === 'locked') return { ok: false, error: LOCKED };
  if (checked === 'limited') return { ok: false, error: TOO_MANY };
  if (checked !== 'ok' || !(await mayEnter(email))) {
    return { ok: false, error: 'That code is not right, or it has expired.' };
  }
  return { ok: true, home: await openSessionFor(email, keep) };
}

/**
 * Sign the browser in as an address that has just proved itself and passed
 * `mayEnter`. Shared by the emailed code and Google (T578), so the two open
 * exactly the same session: the same cookie, epoch, roles and "Keep me signed
 * in". Returns the screen the person's roles start on.
 */
async function openSessionFor(email: string, keep: boolean): Promise<string> {
  if (isAllowed(email)) {
    const epoch = await ownerEpoch(email, true);
    await startSession(newSession({ email, epoch, roles: ['owner'], keep, now: Date.now() }));
    return homeFor(['owner']);
  }
  const member = (await findMember(email))!;
  await startSession(
    newSession({ email: member.email, epoch: member.sessionEpoch, roles: member.roles, keep, now: Date.now() }),
  );
  await stampSignIn(member.id);
  return homeFor(member.roles);
}

// ---------------------------------------------------------------------------
// Continue with Google (T578)
// ---------------------------------------------------------------------------

/**
 * The web client id for Google Identity Services, or null when it is not set
 * and the button should not be on the page. Read at request time, not baked
 * into the build, so setting it is an env change and a restart.
 */
export function googleWebClientId(): string | null {
  return dashboardGoogleClientIds()[0] ?? null;
}

/**
 * A fresh nonce for the Google button, with the signed cookie that binds it to
 * this browser. Called by `GET /login/google`; every rule is in
 * `google-signin-core.ts`.
 */
export async function issueGoogleNonce(): Promise<string> {
  const { nonce, cookie } = mintGoogleNonce(secret(), Date.now());
  const jar = await cookies();
  jar.set(GOOGLE_NONCE_COOKIE, cookie, {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    path: '/login',
    maxAge: Math.round(GOOGLE_NONCE_TTL_MS / 1000),
  });
  return nonce;
}

/**
 * Sign in with the ID token Google Identity Services gave the browser. The
 * token is checked in `decideGoogleSignIn()`, then the session is opened by
 * the same `openSessionFor()` as a correct code. The nonce cookie is deleted
 * whatever the outcome, and a nonce that got as far as a valid token is
 * recorded as used (`claimGoogleNonce`), so sending the cookie again does not
 * get back in.
 */
export async function signInWithGoogle(
  credential: unknown,
  keep = false,
): Promise<{ ok: true; home: string } | { ok: false; error: string }> {
  const jar = await cookies();
  const nonce = readGoogleNonce(secret(), jar.get(GOOGLE_NONCE_COOKIE)?.value, Date.now());
  jar.delete({ name: GOOGLE_NONCE_COOKIE, path: '/login' });
  const decided = await decideGoogleSignIn(credential, {
    clientIds: dashboardGoogleClientIds(),
    nonce,
    allowance: googleAttemptAllowed,
    claimNonce: claimGoogleNonce,
    mayEnter,
  });
  if (!decided.ok) return decided;
  return { ok: true, home: await openSessionFor(decided.email, keep) };
}

/**
 * Mark a Google nonce used, with a `create` so two tries with the same nonce
 * cannot both succeed: the second fails with `already-exists`. `expiresAt` is
 * for the TTL policy on `rateLimits`; by then the cookie that carried the
 * nonce has expired too, so the record is no longer needed. Fails closed.
 */
export async function claimGoogleNonce(nonce: string, now = Date.now()): Promise<boolean> {
  try {
    await db()
      .collection(COLLECTIONS.rateLimits)
      .doc(usedNonceId(nonce))
      .create({
        kind: 'dash-google-nonce',
        usedAt: new Date(now),
        expiresAt: new Date(now + GOOGLE_NONCE_TTL_MS),
      });
    return true;
  } catch (err) {
    if ((err as { code?: unknown }).code !== 6) console.error('[auth] could not record the Google nonce', err);
    return false;
  }
}

/**
 * Whether the confirm-with-a-code step is shown on the six screens that ask
 * for it. Always, now that every organizer signs in with a code; kept as a
 * function so those screens did not change.
 */
export function requirePassphrase(): boolean {
  return true;
}

/**
 * Signs out this browser only, for owners and members alike.
 *
 * From T263 until T312b an owner's sign-out also rotated their epoch, which
 * signed them out everywhere: the only way to cut off a copied cookie or a lost
 * laptop. With 30-day sessions that meant signing out on a laptop also signed
 * out the phone, so the owner asked for it to end only this browser now that
 * "Sign out on all devices" (`signOutEverywhere()`) does the rest on purpose.
 */
export async function signOut(): Promise<void> {
  const jar = await cookies();
  jar.delete(COOKIE);
}

async function rotateOwnerEpoch(email: string): Promise<boolean> {
  try {
    const ref = ownerRef(email);
    await ref.set({ epoch: randomBytes(16).toString('hex'), updatedAt: new Date() }, { merge: true });
    // The same entry a member's "Sign out on all devices" writes (`endMemberSessions`),
    // so the audit log answers "who ended these sessions" for owners too.
    await appendAudit({
      actor: email,
      action: 'team.signOutEverywhere',
      targetPath: `${COLLECTIONS.ownerSessions}/${ref.id}`,
      targetId: ref.id,
      before: {},
      after: { email, owner: true },
    });
    return true;
  } catch (err) {
    console.error('[auth] could not rotate the owner epoch', err);
    return false;
  }
}

/**
 * "Sign out on all devices" (T312): a new epoch for the signed-in person ends
 * every session they hold, here and on any other browser, at its next request.
 * Owners and members each have an epoch of their own, so this touches nobody
 * else.
 */
export async function signOutEverywhere(): Promise<boolean> {
  const jar = await cookies();
  const access = await accessFor(jar.get(COOKIE)?.value);
  let ended = true;
  if (access?.roles.includes('owner') && isAllowed(access.email)) ended = await rotateOwnerEpoch(access.email);
  else if (access) ended = await endMemberSessions(access.email);
  jar.delete(COOKIE);
  return ended;
}

/** Who is signed in and what they hold, or null. Never redirects. */
export async function currentAccess(): Promise<ConsoleAccess | null> {
  const jar = await cookies();
  return accessFor(jar.get(COOKIE)?.value);
}

export async function currentSession(): Promise<ConsoleSession | null> {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  return (await accessFor(token)) ? decode(token) : null;
}

/** Set by `src/middleware.ts` on every request. The same literals live there. */
const PATH_HEADER = 'x-kgc-path';
const ACTION_HEADER = 'x-kgc-action';

/**
 * The page bundles that import a server action, from Next's own manifest.
 *
 * ⚠️ This reads a Next internal: the manifest singleton `app-render` keeps on
 * `globalThis`, checked against next@15.5. There is no public way to ask which
 * screens an action belongs to, and the alternative was a role argument typed
 * into two hundred actions. If an upgrade moves it, this returns nothing, every
 * action is refused to every role but owner, and the desk says so at once —
 * loud and closed, never quiet and open.
 */
function bundlesImporting(actionId: string): string[] {
  const singleton = (globalThis as Record<symbol, unknown>)[
    Symbol.for('next.server.action-manifests')
  ] as
    | { serverActionsManifest?: { node?: Record<string, { workers?: Record<string, unknown> }> } }
    | undefined;
  return Object.keys(singleton?.serverActionsManifest?.node?.[actionId]?.workers ?? {});
}

/**
 * Every page and every server action starts here, and **this is the role
 * guard**. Returns who is asking and what they hold.
 *
 * Three questions, in order: is there a live session; may its roles open the
 * path this request was made to; and, when the request carries a server
 * action, may they open a screen that action belongs to. The third is not
 * implied by the second. Next runs an action id wherever it is posted —
 * verified on 2026-09-20 by posting this file's neighbours at the check-in
 * screen — so without it a check-in account reaches the refund action by
 * posting its id at a URL it is allowed to open.
 *
 * ⚠️ With no path to judge — the middleware did not run — every role but owner
 * is refused with an error rather than a redirect. Home would be refused for
 * the same reason, and a redirect to it would loop.
 */
export async function requireAccess(): Promise<ConsoleAccess> {
  const access = await currentAccess();
  if (!access) redirect('/login');
  if (access.roles.includes('owner')) return access;

  const h = await headers();
  const path = h.get(PATH_HEADER);
  if (path === null) {
    throw new Error('This request did not say which screen it was for, so it was refused.');
  }
  if (!canOpen(access.roles, path)) redirect(homeFor(access.roles));

  const action = h.get(ACTION_HEADER);
  if (action !== null) {
    // `form` is a POST that did not name its action in a header. The id is in a
    // body this function cannot read, so it cannot be checked, so it is refused.
    const known = action === 'form' ? [] : bundlesImporting(action);
    if (!canRunAction(access.roles, known)) redirect(homeFor(access.roles));
  }
  return access;
}

/** `requireAccess()` for the two hundred callers that want only the audit actor. */
export async function requireOrganizer(): Promise<string> {
  return (await requireAccess()).email;
}

/**
 * For the screen that decides who else gets in. The path rule already keeps
 * Admin Settings to owners; this says so a second time, by role, so that moving
 * the screen in `nav.ts` could not quietly hand the team list to somebody else.
 */
export async function requireOwner(): Promise<string> {
  const access = await requireAccess();
  if (!access.roles.includes('owner')) redirect(homeFor(access.roles));
  return access.email;
}

// ---------------------------------------------------------------------------
// The call for papers, by track (T444)
// ---------------------------------------------------------------------------

/**
 * `requireAccess()`, plus which tracks of the call for papers this person may
 * see: `null` for every track, otherwise a set. See `cfpScope()`.
 */
export async function requireCfpAccess(): Promise<{
  access: ConsoleAccess;
  scope: CfpScope;
}> {
  const access = await requireAccess();
  return { access, scope: cfpScope(access.roles, access.cfpScopes) };
}

/**
 * For a call-for-papers action or screen that works on the whole call, every
 * track at once: the settings, the form, the reviewers, the mass sends, the
 * end of a weekly pass. A track owner is sent home. The path rules already
 * keep them off those screens; this holds even when an action from one of
 * them is bundled into a screen they can open, which happens (the submission
 * page imports a component from Dates and emails).
 */
export async function requireCfpAdmin(): Promise<string> {
  const { access, scope } = await requireCfpAccess();
  if (scope !== null) redirect(homeFor(access.roles));
  return access.email;
}

/** Moving a submission between tracks: owners and the program chair. */
export async function requireTrackMover(): Promise<string> {
  const access = await requireAccess();
  if (!canMoveTrack(access.roles)) redirect(homeFor(access.roles));
  return access.email;
}

export { submissionsInScope };

/**
 * For an action on one or more submissions: the audit actor, or `null` when any
 * of them is outside the person's tracks. The caller answers with
 * `OUT_OF_SCOPE` and changes nothing.
 */
export async function requireSubmissionActor(ids: readonly string[]): Promise<string | null> {
  const { access, scope } = await requireCfpAccess();
  return (await submissionsInScope(scope, ids)) ? access.email : null;
}

export const OUT_OF_SCOPE = 'That submission is not in a track you manage. Nothing was changed.';

/**
 * The same guard for `/export/{kind}`, which answers with a status rather than
 * a redirect because the caller asked for a file.
 */
export async function exportAccess(kind: string): Promise<'ok' | 'signed-out' | 'forbidden'> {
  const access = await currentAccess();
  if (!access) return 'signed-out';
  return canExport(access.roles, kind) ? 'ok' : 'forbidden';
}

/**
 * Prove it is still you, for an action that cannot be undone.
 *
 * A session can last 30 days on a remembered device, which is right for
 * editing an agenda and wrong for sending money back: an unattended laptop at a registration desk is the
 * normal state of a conference. So a refund, an erasure and a mass send each
 * ask for a fresh code from the signed-in person's inbox (`sendConfirmCode`),
 * which a passer-by at the desk does not have.
 *
 * The argument is still named for the passphrase it replaced, and the six
 * forms still post it as `passphrase`, so `tests/parity/step-up-guard.test.ts`
 * keeps pinning the same actions.
 */
export async function reauthenticate(supplied: string): Promise<boolean> {
  const access = await currentAccess();
  if (!access) return false;
  return (await checkCode(access.email, 'confirm', supplied)) === 'ok';
}

/** Mail the signed-in organizer a confirmation code. */
export async function sendConfirmCode(): Promise<{ ok: true; email: string } | { ok: false; error: string }> {
  const access = await currentAccess();
  if (!access) return { ok: false, error: 'You have been signed out. Sign in again.' };
  const issued = await issueCode(access.email, 'confirm');
  if (issued === 'limited') return { ok: false, error: TOO_MANY };
  if (issued === 'failed') {
    return { ok: false, error: 'The email with your code could not be sent. Try again in a minute.' };
  }
  return { ok: true, email: access.email };
}

// ---------------------------------------------------------------------------
// Kiosk mode (T535)
// ---------------------------------------------------------------------------

/**
 * Lock this browser into the kiosk. The organizer's session leaves the
 * browser: it is sealed (`sealSession()`) under the server secret and a fresh
 * random key, stored on the server-only `kioskStations` doc, and the browser
 * keeps only a signed cookie holding the kiosk id and that key. So every
 * dashboard page and action finds nobody signed in, the middleware sends
 * every path to the kiosk, and nothing in the browser is a usable session
 * (T538). `tryPin()` + `exitKiosk()` with the right PIN put it back.
 */
export async function enterKiosk(stationId: string): Promise<void> {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  const session = decode(token);
  if (!token || !session) redirect('/login');
  const cookieKey = newKioskKey();
  await db()
    .collection(COLLECTIONS.kioskStations)
    .doc(stationId)
    .update({ heldSession: sealSession(secret(), cookieKey, stationId, token), updatedAt: new Date() });
  jar.set(KIOSK_COOKIE, encodeKioskCookie(secret(), { stationId, key: cookieKey }), {
    ...cookieOptions(session, Date.now()),
    sameSite: 'strict',
  });
  jar.delete(COOKIE);
}

export interface KioskAccess {
  stationId: string;
  /** The organizer whose session the kiosk runs on: the audit actor. */
  actor: string;
}

/** The kiosk this browser is, and the session it holds server-side, if both are live. */
async function heldKioskSession(): Promise<{ stationId: string; token: string } | null> {
  const jar = await cookies();
  const kiosk = decodeKioskCookie(secret(), jar.get(KIOSK_COOKIE)?.value);
  if (!kiosk) return null;
  const snap = await db().collection(COLLECTIONS.kioskStations).doc(kiosk.stationId).get();
  const station = snap.data() as KioskStationDoc | undefined;
  if (!station || station.endedAt) return null;
  const token = openSession(secret(), kiosk.key, kiosk.stationId, station.heldSession);
  return token ? { stationId: kiosk.stationId, token } : null;
}

/**
 * The kiosk's own guard, in place of `requireAccess()` for the kiosk screen
 * and its four actions. It asks the same question of the held session that
 * `requireAccess()` asks of the cookie (a live epoch, a member not removed),
 * and also that the session's roles could open Kiosk Check-in. So "Sign out
 * on all devices", or removing the member, stops the kiosk too.
 *
 * Null rather than a redirect: the kiosk screen shows its own "signed out"
 * state, because a redirect to /login would be bounced straight back here by
 * the middleware while the kiosk cookie is set.
 */
export async function currentKiosk(): Promise<KioskAccess | null> {
  const held = await heldKioskSession();
  if (!held) return null;
  const access = await accessFor(held.token);
  if (!access || !canOpen(access.roles, '/attendees/check-in-and-checkout/kiosk-check-in')) {
    // The staff session behind it is gone for good (signed out everywhere,
    // removed, expired): end the station now, so the dashboard stops listing
    // it as running, rather than waiting for somebody to press Sign in (T542).
    await endHeldStation(held.stationId).catch(() => undefined);
    return null;
  }
  return { stationId: held.stationId, actor: access.email };
}

/** Mark a station ended, if it is not already, and throw its held session away. */
async function endHeldStation(stationId: string): Promise<void> {
  const ref = db().collection(COLLECTIONS.kioskStations).doc(stationId);
  await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    const s = snap.data() as KioskStationDoc;
    tx.update(ref, { heldSession: FieldValue.delete(), updatedAt: new Date(), ...(s.endedAt ? {} : { endedAt: new Date() }) });
  });
}

/**
 * Leave the kiosk: put the organizer's session back. Only with the sealed
 * session `tryPin()` released after checking the PIN; opened here with this
 * browser's cookie key, so it comes back only to the browser that held it.
 */
export async function exitKiosk(sealed: string): Promise<void> {
  const jar = await cookies();
  const kiosk = decodeKioskCookie(secret(), jar.get(KIOSK_COOKIE)?.value);
  jar.delete(KIOSK_COOKIE);
  const token = kiosk ? openSession(secret(), kiosk.key, kiosk.stationId, sealed) : null;
  const session = token ? decode(token) : null;
  if (token && session) jar.set(COOKIE, token, cookieOptions(session, Date.now()));
}

/**
 * Drop a kiosk whose session has ended. Signs nobody in. A station left
 * running (its organizer signed out everywhere, say) is marked ended and its
 * held session thrown away, so the dashboard stops listing it as running.
 */
export async function forgetKiosk(): Promise<void> {
  const jar = await cookies();
  const kiosk = decodeKioskCookie(secret(), jar.get(KIOSK_COOKIE)?.value);
  jar.delete(KIOSK_COOKIE);
  if (!kiosk) return;
  await endHeldStation(kiosk.stationId);
}
