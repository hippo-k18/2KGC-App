import { COLLECTIONS } from '@kgc/shared';
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';

import { ensureAppAccount } from './app-sign-in.js';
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
  | { ok: true; token: string; uid: string }
  | {
      ok: false;
      reason: 'invalid-argument' | 'not-configured' | 'invalid-token' | 'email-unverified' | 'resource-exhausted';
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

  const { uid } = await ensureAppAccount(db, auth, {
    email: verified.identity.email,
    name: verified.identity.name,
    method: 'google',
  });
  return { ok: true, uid, token: await auth.createCustomToken(uid) };
}
