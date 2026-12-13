import { createHash } from 'node:crypto';

import { COLLECTIONS } from '@kgc/shared';
import type { Firestore } from 'firebase-admin/firestore';

/**
 * The door every `/api/app/*` route (T563) goes through: a Firebase ID token
 * from the app, checked here rather than in `firestore.rules`, because these
 * routes read and write with the Admin SDK and the rules never see them.
 *
 * Who gets through: a token that verifies, carries `registered: true` (minted
 * only by the website at app sign-in), has a verified address (every address
 * that matters here, the staff list and the export's recipient, is matched on
 * it), and is not the shared demo login, which is read-only everywhere.
 *
 * Plain functions with the store and the verifier passed in, so the routes are
 * thin adapters and this is tested with fakes (`app-*-core.test.ts`).
 */

export interface AppToken {
  uid: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  registered?: unknown;
  demo?: unknown;
}

export interface AppDeps {
  db: Firestore;
  verifyIdToken: (token: string) => Promise<AppToken>;
  now: Date;
}

export interface AppResult {
  status: number;
  body: Record<string, unknown>;
}

export const fail = (
  status: number,
  error: string,
  message: string,
  extra: Record<string, unknown> = {},
): AppResult => ({ status, body: { error, ...extra, message } });

export const ok = (body: Record<string, unknown>): AppResult => ({ status: 200, body });

export type Caller = { uid: string; email: string; name?: string };

/**
 * The signed-in caller, or the answer to send instead. The address comes back
 * folded to lower case, which is how every list here stores it.
 */
export async function appCaller(
  deps: Pick<AppDeps, 'verifyIdToken'>,
  bearer: string | undefined,
): Promise<{ caller: Caller } | { refused: AppResult }> {
  if (!bearer) return { refused: fail(401, 'unauthenticated', 'Sign in to do this.') };
  let token: AppToken;
  try {
    token = await deps.verifyIdToken(bearer);
  } catch {
    return { refused: fail(401, 'unauthenticated', 'Your sign-in has expired. Sign in again.') };
  }
  const email = (token.email ?? '').trim().toLowerCase();
  if (token.demo === true) {
    return { refused: fail(403, 'permission-denied', 'The demo account cannot do this.') };
  }
  if (token.registered !== true || !email) {
    return { refused: fail(403, 'permission-denied', 'Your account cannot do this yet. Sign out and sign in again.') };
  }
  if (token.email_verified !== true) {
    return { refused: fail(403, 'permission-denied', 'Your email address is not confirmed yet. Sign in with an emailed code first.') };
  }
  const name = typeof token.name === 'string' && token.name.trim() ? token.name.trim() : undefined;
  return { caller: { uid: token.uid, email, ...(name ? { name } : {}) } };
}

/** A `rateLimits` id for one account and one kind of request. The uid is hashed, as the zoom route does. */
export function uidLimiterId(scope: string, uid: string): string {
  return `lim_${scope}_uid_${createHash('sha256').update(uid).digest('hex').slice(0, 24)}`;
}

/** The person's own display name: their profile, then the token, then their address. */
export async function displayNameOf(db: Firestore, caller: Caller): Promise<string> {
  try {
    const snap = await db.collection(COLLECTIONS.users).doc(caller.uid).get();
    const name = String((snap.data() as { name?: unknown } | undefined)?.name ?? '').trim();
    if (name) return name;
  } catch (err) {
    console.error('[app-api] could not read the profile name', err);
  }
  return caller.name ?? caller.email;
}

/** Ids from the app: document ids, nothing that could be a path. */
export const DOC_ID = /^[A-Za-z0-9_-]{1,128}$/;
