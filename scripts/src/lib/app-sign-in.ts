import { COLLECTIONS, EVENT_ID } from '@kgc/shared';
import type { RegistrationDoc } from '@kgc/shared';
import type { Auth, UserRecord } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';

import { normaliseEmail, registrationId } from './ids.js';

/**
 * The one place an app sign-in turns a proven email address into an account.
 *
 * Both ways in call it: the emailed six-digit code (`otp-core.ts`) and Sign in
 * with Google (`google-sign-in.ts`). Each has already proved the caller
 * controls the address before this runs.
 *
 * ── Every app account is the same (owner, 2026-12-01) ──────────────────────
 *
 * Until T477 an address with no active ticket was refused. Now anybody who
 * proves an address gets a normal attendee account: the `registered` claim and
 * `roles: ['attendee']`, exactly what a ticket holder gets, so the rules treat
 * them identically. That includes the People directory and messaging. Ticket
 * status still lives where organizers use it (`registrations`, the badge,
 * check-in); it just no longer decides who may use the app.
 *
 * ── One address, one account ───────────────────────────────────────────────
 *
 * The lookup order is the one `provisionAttendeeAccount` uses: the uid derived
 * from the address first, then any account holding the address, and only then
 * a new account under the derived uid. So a ticket holder who signs in with
 * Google lands in the account their purchase made, and whichever of purchase,
 * code or Google runs first owns the uid. No second account is ever made for
 * an address that already has one.
 *
 * ── An address its holder never proved is not adopted (T565) ──────────────
 *
 * "Any account holding the address" used to mean any account at all. Anyone
 * can make an account hold an address they do not own: sign up with it
 * (`accounts:signUp`), or change their own account's address through the
 * public Auth API (`accounts:update`). Either leaves it unverified. When the
 * real owner later proved the address, they landed in that account, it was
 * marked verified, and the squatter's existing session refreshed into a
 * verified token for the owner's address: the Demo exchange as them, their
 * registration and its QR secret.
 *
 * So an account found by address alone is adopted only when it is the
 * address's own derived uid, its address is verified, or an organizer granted
 * it more than attendee access (`isPrivilegedAccount`). Any other holder is a
 * squatter: its sessions are revoked, the address is taken off it (put back to
 * the address its profile was made with, when that is free), and the person
 * who proved the address gets their own account under the derived uid. The
 * squatter's account is otherwise left as it was, unverified.
 *
 * ── Claims ─────────────────────────────────────────────────────────────────
 *
 * Stamped only when `registered` is missing, carrying forward every other
 * claim and any roles already granted (an organizer or speaker granted by
 * `npm run claims` must not be demoted by signing in). Never read from the
 * client.
 */

const ALT_EMAIL_QUERY_LIMIT = 5;

/** Lookups before `ensureAppAccount` gives up on an address that keeps changing hands. */
const MAX_ACCOUNT_ATTEMPTS = 4;

/**
 * How the caller proved the address. `exchange` is the Demo Conference's
 * live-to-demo hand-over (`/api/demo/auth/exchange`, T522): the person already
 * proved the address to the live project, so like Google there is no password
 * to set and none is asked for.
 */
export type SignInMethod = 'code' | 'google' | 'apple' | 'exchange';

/** Methods that never leave the app asking for a password. */
const PASSWORDLESS: ReadonlySet<SignInMethod> = new Set(['google', 'apple', 'exchange']);

export interface AppAccountInput {
  email: string;
  method: SignInMethod;
  /** From Google's profile or Apple's first sign-in. Used only for a new profile. */
  name?: string;
}

export interface AppAccountResult {
  uid: string;
  /** This call created the Auth account. */
  created: boolean;
  /** This call wrote the `registered` claim. */
  claimsStamped: boolean;
  /** An active ticket was found for the address. For logs and tests only. */
  hasTicket: boolean;
}

export async function findActiveRegistration(
  db: Firestore,
  email: string,
): Promise<RegistrationDoc | undefined> {
  const primary = await db.collection(COLLECTIONS.registrations).doc(registrationId(email)).get();
  if (primary.exists) {
    const data = primary.data() as RegistrationDoc;
    if (data.status === 'active') return data;
  }

  // Any other ticket on this address. A second purchase, a comp pass or a
  // group seat is stored under its own id, not `registrationId(email)`, so the
  // lookup above misses it (T259 #7). Two equality filters, served by the
  // automatic single-field indexes.
  const byEmail = await db
    .collection(COLLECTIONS.registrations)
    .where('email', '==', email)
    .where('status', '==', 'active')
    .limit(ALT_EMAIL_QUERY_LIMIT)
    .get();
  const other = byEmail.docs.find((d) => (d.data() as RegistrationDoc).eventId === EVENT_ID);
  if (other) return other.data() as RegistrationDoc;

  const altSnap = await db
    .collection(COLLECTIONS.registrations)
    .where('altEmails', 'array-contains', email)
    .limit(ALT_EMAIL_QUERY_LIMIT)
    .get();
  const active = altSnap.docs.find((d) => {
    const data = d.data() as RegistrationDoc;
    return data.status === 'active' && data.eventId === EVENT_ID;
  });
  return active?.data() as RegistrationDoc | undefined;
}

const notFound = (err: { code?: string }) => {
  if (err.code === 'auth/user-not-found') return null;
  throw err;
};

const PLAIN_CLAIMS = new Set(['registered', 'roles', 'eventId']);

/**
 * An account holding more than a plain attendee's access: an organizer or
 * speaker role, the demo flag, or any other claim set by hand. Claims are
 * server-only, so nobody can make their own account privileged.
 */
export function isPrivilegedAccount(user: UserRecord): boolean {
  const claims = (user.customClaims ?? {}) as Record<string, unknown>;
  const roles = Array.isArray(claims.roles) ? claims.roles : [];
  if (roles.some((r) => r !== 'attendee')) return true;
  return Object.entries(claims).some(([k, v]) => !PLAIN_CLAIMS.has(k) && Boolean(v));
}

/**
 * Whether an account found by email may be treated as that address's owner
 * (T565). Its own derived uid, a verified address, or an organizer-granted
 * claim. Not an account that merely holds the address: its holder can put any
 * free address on it, unverified, through the public Auth API.
 */
function ownsAddress(user: UserRecord, address: string): boolean {
  if (normaliseEmail(user.email ?? '') !== address) return false;
  if (user.uid === registrationId(address)) return true;
  return user.emailVerified || isPrivilegedAccount(user);
}

export interface AppAccountLookup {
  /** The account that owns the address, to sign in to. */
  account: UserRecord | null;
  /** An account holding the address without having proved it (T565). Never signed in to. */
  squatter: UserRecord | null;
}

/**
 * The existing account for an address, and any account squatting on it.
 * Derived uid first, then by email; see `findAppAccount`.
 */
export async function lookupAppAccount(auth: Auth, email: string): Promise<AppAccountLookup> {
  const address = normaliseEmail(email);
  const byUid = await auth.getUser(registrationId(address)).catch(notFound);
  if (byUid && normaliseEmail(byUid.email ?? '') === address) return { account: byUid, squatter: null };
  const byEmail = await auth.getUserByEmail(address).catch(notFound);
  if (!byEmail) return { account: null, squatter: null };
  return ownsAddress(byEmail, address) ? { account: byEmail, squatter: null } : { account: null, squatter: byEmail };
}

/**
 * The existing account for an address: derived uid first, then by email.
 *
 * ⚠️ The derived-uid match counts only while that account still HOLDS the
 * address (T478). When an organizer corrects a ticket's email, the dashboard
 * moves the Auth account to the new address and it keeps the uid derived from
 * the old one. Trusting the uid alone handed the corrected person's account to
 * whoever controls the old, wrong address.
 *
 * ⚠️ The by-email match counts only for an account that owns the address
 * (T565): verified, or privileged. One whose holder merely put the address on
 * it is not returned; `ensureAppAccount` takes the address off it.
 */
export async function findAppAccount(auth: Auth, email: string): Promise<UserRecord | null> {
  return (await lookupAppAccount(auth, email)).account;
}

/** Where a squatter's address goes when nothing better is free. Reserved TLD: never delivered. */
export function releasedAddress(uid: string): string {
  return `released.${uid.toLowerCase()}@kgc.invalid`;
}

/**
 * Take an address off an account that holds it without having proved it
 * (T565), before the person who did prove it gets an account for it.
 *
 * Its refresh tokens are revoked FIRST, so no session of the squatter's can
 * refresh into a token for an account that is about to be verified, nor carry
 * on as the address. The address then goes back to the one its profile was
 * made with (written by the server, and not something a client can change),
 * when that is free; otherwise to a placeholder that can never receive mail.
 * The account is not deleted, disabled or verified; its holder can still reach
 * it by any sign-in still linked to it.
 */
async function releaseAddress(db: Firestore, auth: Auth, squatter: UserRecord, address: string): Promise<void> {
  await auth.revokeRefreshTokens(squatter.uid);

  const profile = await db.collection(COLLECTIONS.users).doc(squatter.uid).get();
  const stored = profile.exists ? profile.get('email') : undefined;
  const original = typeof stored === 'string' ? normaliseEmail(stored) : '';
  let target = releasedAddress(squatter.uid);
  if (original && original !== address && original.includes('@')) {
    const holder = await auth.getUserByEmail(original).catch(notFound);
    if (!holder || holder.uid === squatter.uid) target = original;
  }
  try {
    await auth.updateUser(squatter.uid, { email: target, emailVerified: false });
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code !== 'auth/email-already-exists' && code !== 'auth/invalid-email') throw err;
    await auth.updateUser(squatter.uid, { email: releasedAddress(squatter.uid), emailVerified: false });
  }
  console.warn(`[ensureAppAccount] released an unproven address from account ${squatter.uid} (T565)`);
}

/**
 * Make the account for an address that has none. Under the derived uid when it
 * is free; under an automatic one when the derived uid belongs to an account
 * that has since moved to another address. Never adopts that moved account.
 */
async function createAppAccount(auth: Auth, email: string, name?: string): Promise<UserRecord | null> {
  const derived = registrationId(email);
  const holder = await auth.getUser(derived).catch(notFound);
  const base = { email, emailVerified: true, ...(name ? { displayName: name } : {}) };
  try {
    return await auth.createUser(holder ? base : { uid: derived, ...base });
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === 'auth/email-already-exists') return null; // a concurrent sign-in won
    if (code !== 'auth/uid-already-exists') throw err;
    // The derived uid was taken between the check and the create. If it went
    // to this address, the caller adopts it; if not, an automatic uid.
    const now = await auth.getUser(derived).catch(notFound);
    if (now && normaliseEmail(now.email ?? '') === email) return null;
    return auth.createUser(base);
  }
}

/**
 * The app's claims on an existing account, stamped only when `registered` is
 * missing and carrying every other claim forward. Nothing else: no address is
 * read or marked verified, which is why Sign in with Apple uses this alone for
 * an account whose current address it cannot vouch for (T560). True when it
 * wrote.
 */
export async function stampAppClaims(auth: Auth, user: UserRecord): Promise<boolean> {
  const claims = (user.customClaims ?? {}) as Record<string, unknown> & {
    registered?: boolean;
    roles?: unknown;
  };
  if (claims.registered === true) return false;
  const roles = Array.isArray(claims.roles) && claims.roles.length > 0 ? claims.roles : ['attendee'];
  await auth.setCustomUserClaims(user.uid, { ...claims, registered: true, roles, eventId: EVENT_ID });
  return true;
}

/**
 * ⚠️ `input.email` must be an address the caller proved in THIS request: a
 * code just redeemed, or a provider token's own verified `email`. It is marked
 * verified on the account. Never pass an account's stored address, which its
 * holder can change through the public Auth API (T530, T560).
 */
export async function ensureAppAccount(
  db: Firestore,
  auth: Auth,
  input: AppAccountInput,
): Promise<AppAccountResult> {
  const email = normaliseEmail(input.email);
  const registration = await findActiveRegistration(db, email);

  let user: UserRecord | null = null;
  let created = false;
  for (let attempt = 0; !user; attempt++) {
    if (attempt === MAX_ACCOUNT_ATTEMPTS) {
      throw new Error(`ensureAppAccount: no account for ${email} after ${attempt} attempts`);
    }
    const found = await lookupAppAccount(auth, email);
    if (found.account) {
      user = found.account;
      // The caller just proved the address, which is what this flag means.
      // Only ever on the account that owns it (T565): see `lookupAppAccount`.
      if (!user.emailVerified) await auth.updateUser(user.uid, { emailVerified: true });
      break;
    }
    // Somebody else's account holds the address without having proved it.
    // Its sessions go before anything is made or verified for the address.
    if (found.squatter) await releaseAddress(db, auth, found.squatter, email);
    user = await createAppAccount(auth, email, input.name);
    if (user) created = true;
    // Otherwise a concurrent sign-in won the create, or the address was taken
    // again in between: look again rather than fail or make a second account.
  }

  const uid = user.uid;
  const claimsStamped = await stampAppClaims(auth, user);

  // The profile, written once and never merged over (see app-account-core.ts
  // for why a re-write would undo the attendee's own privacy choices). Hidden
  // from People until the attendee turns that on themselves.
  const userRef = db.collection(COLLECTIONS.users).doc(uid);
  const profileSnap = await userRef.get();

  // A purchase gives a new account a six-digit temporary password and makes
  // the app demand a new one (`mustChangePassword`). Somebody signing in with
  // Google has no use for either: the weak password is removed from the
  // account and the prompt is cleared, so they land on Home. A password the
  // attendee chose themselves (flag already false) is never touched. The demo
  // exchange is treated the same way.
  if (PASSWORDLESS.has(input.method) && profileSnap.exists && profileSnap.get('mustChangePassword') === true) {
    if (user.providerData.some((p) => p.providerId === 'password')) {
      await auth.updateUser(uid, { providersToUnlink: ['password'] });
    }
    await userRef.update({ mustChangePassword: false, mustSetPassword: false, updatedAt: new Date() });
  }

  // The address has a ticket now: it is an attendee on organizer lists.
  if (profileSnap.exists && registration && profileSnap.get('appOnly') === true) {
    await userRef.update({ appOnly: false, updatedAt: new Date() });
  }

  if (!profileSnap.exists) {
    const now = new Date();
    await userRef.set(
      {
        eventId: EVENT_ID,
        email,
        name: registration?.name || input.name || email,
        interests: [],
        onboarded: false,
        visibleInDirectory: false,
        messagingEnabled: true,
        notificationPrefs: { announcements: true, messages: true, sessionReminders: true },
        roles: ['attendee'],
        // No ticket on this address: an app account, not an attendee, as far
        // as organizer lists and mailings go (UserDoc.appOnly).
        ...(registration ? {} : { appOnly: true }),
        // A code sign-in on a brand new account asks for a password next, as it
        // always has. Somebody who signed in with Google, or came across from
        // the live app by `exchange`, has nothing to set.
        ...(created && input.method === 'code' ? { mustChangePassword: true, mustSetPassword: true } : {}),
        createdAt: now,
        updatedAt: now,
      },
      { merge: true },
    );
  }

  return { uid, created, claimsStamped, hasTicket: Boolean(registration) };
}
