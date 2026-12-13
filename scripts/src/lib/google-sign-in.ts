import { COLLECTIONS } from '@kgc/shared';
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';

import type { UserRecord } from 'firebase-admin/auth';

import { ensureAppAccount, findAppAccount } from './app-sign-in.js';
import { verifyGoogleIdToken, type KeyFetcher } from './google-id-token.js';
import { ipCounterId, tickWindow, type WindowCounterDoc } from './rate-limit.js';

/**
 * Sign in with Google (T477): a Google ID token in, a Firebase custom token out.
 *
 * The app's native Google sheet hands the app an ID token; the app posts it to
 * `apps/web` at `/api/auth/google`, which calls this. The token is verified
 * here (`google-id-token.ts`), never trusted from the client, and the account
 * is found or made by `ensureAppAccount`, the same step the emailed code uses.
 * That is what puts a ticket holder's Google sign-in in the account their
 * purchase made: one address, one uid.
 *
 * Why a custom token and not Firebase's own Google provider: the server
 * decides the uid and the claims before the app holds any session, so there is
 * no moment where a fresh Google account exists without its claims, and no
 * "account exists with different credential" dead end for a ticket holder
 * whose account has no Google provider linked.
 */

export const GOOGLE_IP_WINDOW_MINUTES = 15;
/** Same budget as the code paths: one venue NAT is one IP. */
export const GOOGLE_IP_MAX = 600;

export type GoogleSignInOutcome =
  /** `email` is Google's verified address from this token: the only one a caller may treat as proven. */
  | { ok: true; token: string; uid: string; email: string }
  | {
      ok: false;
      reason:
        | 'invalid-argument'
        | 'not-configured'
        | 'invalid-token'
        | 'email-unverified'
        | 'resource-exhausted'
        | 'use-code';
    };

async function ipLimited(db: Firestore, ip: string): Promise<boolean> {
  const ref = db.collection(COLLECTIONS.rateLimits).doc(ipCounterId('googleSignIn', ip));
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const next = tickWindow(
      snap.data() as WindowCounterDoc | undefined,
      'googleSignIn-ip',
      new Date(),
      GOOGLE_IP_WINDOW_MINUTES * 60_000,
      GOOGLE_IP_MAX,
    );
    if (!next) return true;
    tx.set(ref, next);
    return false;
  });
}

export async function signInWithGoogle(
  db: Firestore,
  auth: Auth,
  idToken: unknown,
  ip: string | undefined,
  opts: { clientIds?: string[]; keys?: KeyFetcher; now?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<GoogleSignInOutcome> {
  if (typeof idToken !== 'string' || idToken.length === 0) return { ok: false, reason: 'invalid-argument' };
  if (ip && (await ipLimited(db, ip))) return { ok: false, reason: 'resource-exhausted' };

  const verified = await verifyGoogleIdToken(idToken, opts);
  if (!verified.ok) return { ok: false, reason: verified.reason };

  const { email, sub } = verified.identity;
  const existing = await findAppAccount(auth, email);
  if (existing && !googleMayJoin(existing, email, sub)) return { ok: false, reason: 'use-code' };

  const { uid } = await ensureAppAccount(db, auth, {
    email: verified.identity.email,
    name: verified.identity.name,
    method: 'google',
  });
  await linkGoogle(auth, uid, verified.identity);
  return { ok: true, uid, email: verified.identity.email, token: await auth.createCustomToken(uid) };
}

const PLAIN_CLAIMS = new Set(['registered', 'roles', 'eventId']);

/**
 * An account holding more than a plain attendee's access: an organizer or
 * speaker role, the demo flag, or any other claim set by hand.
 */
export function isPrivilegedAccount(user: UserRecord): boolean {
  const claims = (user.customClaims ?? {}) as Record<string, unknown>;
  const roles = Array.isArray(claims.roles) ? claims.roles : [];
  if (roles.some((r) => r !== 'attendee')) return true;
  return Object.entries(claims).some(([k, v]) => !PLAIN_CLAIMS.has(k) && Boolean(v));
}

/**
 * Whether a verified Google identity may sign in to this existing account
 * (T478 advisory 1). For a Gmail address Google owns the mailbox, so its word
 * is current. For any other address Google only says the address was verified
 * once, possibly years ago, which is not enough to hand over an organizer's or
 * the demo login's account. Those need an emailed code, unless this Google
 * identity is already linked to the account. Plain attendee accounts are not
 * held to this: the code path would let the same mailbox in anyway.
 */
export function googleMayJoin(user: UserRecord, email: string, sub: string): boolean {
  if (!isPrivilegedAccount(user)) return true;
  if (email.endsWith('@gmail.com')) return true;
  return user.providerData.some((p) => p.providerId === 'google.com' && p.uid === sub);
}

/**
 * Record the Google identity on the account, so the console shows it and a
 * later sign-in by the same Google account is recognised. Best effort: a
 * Google id already linked elsewhere is logged and left alone.
 */
async function linkGoogle(
  auth: Auth,
  uid: string,
  identity: { sub: string; email: string; name?: string },
): Promise<void> {
  try {
    const user = await auth.getUser(uid);
    if (user.providerData.some((p) => p.providerId === 'google.com')) return;
    await auth.updateUser(uid, {
      providerToLink: {
        providerId: 'google.com',
        uid: identity.sub,
        email: identity.email,
        ...(identity.name ? { displayName: identity.name } : {}),
      },
    });
  } catch (err) {
    console.error('[signInWithGoogle] could not link the Google identity to', uid, (err as Error).message);
  }
}
