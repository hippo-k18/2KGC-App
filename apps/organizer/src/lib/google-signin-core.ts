import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { verifyGoogleIdToken, type KeyFetcher } from '@kgc/scripts/src/lib/google-id-token';

/**
 * "Continue with Google" on the dashboard sign-in page (T578).
 *
 * Pure apart from what is passed in, so `google-signin-core.test.ts` can pin
 * every rule. `lib/auth.ts` wires it to Firestore and the cookie jar.
 *
 * The page loads Google Identity Services, which hands the browser a Google ID
 * token. Nothing in that token is trusted until all of this holds:
 *
 *  1. **This IP has not asked too often** (the same per-IP budget as the code
 *     form's address lookup).
 *  2. **The token is Google's, for our web client** (`verifyGoogleIdToken`:
 *     signature, issuer, `aud`, expiry, `email_verified`).
 *  3. **Its `nonce` is the one this browser was given.** The page asks
 *     `/login/google` for a nonce, which also sets a short-lived httpOnly
 *     cookie holding it under an HMAC. A token lifted from somebody else's
 *     browser carries their nonce, and nobody can mint a cookie for it without
 *     the server secret, so the token is no use anywhere else. The cookie is
 *     deleted after one try, but a client can ignore that and send it again,
 *     so the server also records each nonce it accepts (T595, `claimNonce`).
 *     A second sign-in with the same cookie and token is refused, not only
 *     in a browser that obeyed the delete.
 *  4. **The address may get in at all**: the same `mayEnter` the code form
 *     asks, so an unknown address gets the same "Email not recognised".
 *  5. **Google is the mail host for the address**: an `@gmail.com` address, or
 *     a Google Workspace account (`hd`) for that same domain. For any other
 *     address Google only knows it was verified once, perhaps years ago, and
 *     that is not enough to open the dashboard (the same rule as the app's
 *     privileged accounts, T478 advisory 5). Those people use the emailed code.
 */

export const GOOGLE_NONCE_COOKIE = 'kgc_google_nonce';
/** Long enough to pick an account in Google's window, short enough to be useless later. */
export const GOOGLE_NONCE_TTL_MS = 10 * 60 * 1000;

export const GOOGLE_MESSAGES = {
  notRecognised: 'Email not recognised. Ask a KGC organizer to add you.',
  tooMany: 'Too many sign-in attempts. Wait a while, then try again.',
  failed: 'Google sign-in did not work. Try again, or use an emailed code.',
  expired: 'That took too long. Try again.',
  unverified: 'This Google account has no verified email address.',
  useCode: 'Sign in to this address with an emailed code.',
  notConfigured: 'Google sign-in is not set up here. Use an emailed code.',
} as const;

function mac(secret: string, payload: string): string {
  return createHmac('sha256', secret).update(`google-nonce\u0000${payload}`).digest('base64url');
}

/** A fresh nonce for Google, and the signed cookie that vouches for it. */
export function mintGoogleNonce(secret: string, now: number): { nonce: string; cookie: string } {
  const nonce = randomBytes(24).toString('base64url');
  const payload = `${nonce}.${now + GOOGLE_NONCE_TTL_MS}`;
  return { nonce, cookie: `${payload}.${mac(secret, payload)}` };
}

/** The nonce a cookie vouches for, or null if it is forged, malformed or stale. */
export function readGoogleNonce(secret: string, cookie: string | undefined, now: number): string | null {
  if (!cookie) return null;
  const parts = cookie.split('.');
  if (parts.length !== 3) return null;
  const [nonce, until, sig] = parts;
  const a = Buffer.from(sig);
  const b = Buffer.from(mac(secret, `${nonce}.${until}`));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  if (!nonce || !/^\d+$/.test(until) || Number(until) < now) return null;
  return nonce;
}

/**
 * The `rateLimits` document that marks a nonce as used (T595). A hash, so the
 * stored id is no use as a nonce. In `rateLimits` because that collection is
 * already server-only and already carries the `expiresAt` TTL policy
 * (`docs/deploy-functions.md` step 12); a used nonce is worthless once its
 * cookie has expired, so the record need not outlive it.
 */
export function usedNonceId(nonce: string): string {
  return `dash-google-nonce__${createHash('sha256').update(nonce).digest('hex')}`;
}

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Whether Google is the mail host for this address, by the token's own claims. */
export function googleOwnsAddress(email: string, hd: string | undefined): boolean {
  const domain = email.slice(email.lastIndexOf('@') + 1).toLowerCase();
  if (domain === 'gmail.com' || domain === 'googlemail.com') return true;
  return Boolean(hd) && hd === domain;
}

export interface GoogleSignInDeps {
  /** Our web client id(s). Empty means the button should not be on the page. */
  clientIds: string[];
  /** The nonce from this browser's cookie, already checked (`readGoogleNonce`). */
  nonce: string | null;
  /** One attempt from this IP; false once the budget is spent. */
  allowance: () => Promise<boolean>;
  /**
   * Record that this nonce has been used, once and for all. False when it
   * already was (a replayed cookie and token pair), or when the record could
   * not be written: either way, no session. Asked only once the token is
   * Google's and carries this nonce, so a stranger cannot spend somebody
   * else's.
   */
  claimNonce: (nonce: string) => Promise<boolean>;
  /** The code form's rule: an owner on the allowlist or a team member not removed. */
  mayEnter: (email: string) => Promise<boolean>;
  keys?: KeyFetcher;
  now?: number;
  env?: NodeJS.ProcessEnv;
}

export type GoogleDecision = { ok: true; email: string } | { ok: false; error: string };

/** Everything but opening the session. */
export async function decideGoogleSignIn(credential: unknown, deps: GoogleSignInDeps): Promise<GoogleDecision> {
  if (deps.clientIds.length === 0) return { ok: false, error: GOOGLE_MESSAGES.notConfigured };
  if (typeof credential !== 'string' || credential.length === 0 || credential.length > 8192) {
    return { ok: false, error: GOOGLE_MESSAGES.failed };
  }
  if (!(await deps.allowance())) return { ok: false, error: GOOGLE_MESSAGES.tooMany };
  if (!deps.nonce) return { ok: false, error: GOOGLE_MESSAGES.expired };

  const verified = await verifyGoogleIdToken(credential, {
    clientIds: deps.clientIds,
    keys: deps.keys,
    now: deps.now,
    env: deps.env,
  });
  if (!verified.ok) {
    if (verified.reason === 'email-unverified') return { ok: false, error: GOOGLE_MESSAGES.unverified };
    if (verified.reason === 'not-configured') return { ok: false, error: GOOGLE_MESSAGES.notConfigured };
    return { ok: false, error: GOOGLE_MESSAGES.failed };
  }
  const { email, hd, nonce } = verified.identity;
  if (!nonce || !sameText(nonce, deps.nonce)) return { ok: false, error: GOOGLE_MESSAGES.failed };
  if (!(await deps.claimNonce(deps.nonce))) return { ok: false, error: GOOGLE_MESSAGES.failed };
  if (!(await deps.mayEnter(email))) return { ok: false, error: GOOGLE_MESSAGES.notRecognised };
  if (!googleOwnsAddress(email, hd)) return { ok: false, error: GOOGLE_MESSAGES.useCode };
  return { ok: true, email };
}

/** The web client id(s) from the environment: `GOOGLE_WEB_CLIENT_ID`, comma or space separated. */
export function dashboardGoogleClientIds(env: Record<string, string | undefined> = process.env): string[] {
  return (env.GOOGLE_WEB_CLIENT_ID ?? '')
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !s.startsWith('REPLACE_'));
}
