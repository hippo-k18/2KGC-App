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
 * ── Claims ─────────────────────────────────────────────────────────────────
 *
 * Stamped only when `registered` is missing, carrying forward every other
 * claim and any roles already granted (an organizer or speaker granted by
 * `npm run claims` must not be demoted by signing in). Never read from the
 * client.
 */

const ALT_EMAIL_QUERY_LIMIT = 5;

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

/**
 * The existing account for an address: derived uid first, then by email.
 *
 * ⚠️ The derived-uid match counts only while that account still HOLDS the
 * address (T478). When an organizer corrects a ticket's email, the dashboard
 * moves the Auth account to the new address and it keeps the uid derived from
 * the old one. Trusting the uid alone handed the corrected person's account to
 * whoever controls the old, wrong address.
 */
export async function findAppAccount(auth: Auth, email: string): Promise<UserRecord | null> {
  const address = normaliseEmail(email);
  const byUid = await auth.getUser(registrationId(address)).catch(notFound);
  if (byUid && normaliseEmail(byUid.email ?? '') === address) return byUid;
  return auth.getUserByEmail(address).catch(notFound);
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

  let user = await findAppAccount(auth, email);
  let created = false;
  if (!user) {
    user = await createAppAccount(auth, email, input.name);
    if (user) {
      created = true;
    } else {
      // Two sign-ins for one new address at once: the other one won the
      // create. Adopt its account rather than fail or make a second.
      user = await findAppAccount(auth, email);
      if (!user) throw new Error(`ensureAppAccount: no account for ${email} after a lost create race`);
    }
  } else if (!user.emailVerified) {
    // The caller just proved the address, which is what this flag means.
    await auth.updateUser(user.uid, { emailVerified: true });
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
