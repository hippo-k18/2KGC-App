import { createPublicKey, verify as verifySignature, type JsonWebKey } from 'node:crypto';

/**
 * Verifies a Google ID token from the app's "Sign in with Google" button.
 *
 * The app gets the token from Google's native sign-in sheet and posts it to
 * `/api/auth/google`. Nothing in it is trusted until this has checked:
 *
 *   - the RS256 signature, against Google's published keys (fetched and cached
 *     for as long as Google's Cache-Control allows);
 *   - `iss` is Google;
 *   - `aud` is one of OUR OAuth client ids (`GOOGLE_OAUTH_CLIENT_IDS`), so a
 *     token minted for somebody else's app cannot be replayed here;
 *   - `exp` has not passed and `iat` is not in the future (60 s of skew);
 *   - `email` is present and `email_verified` is true. The address is what
 *     links a Google sign-in to an existing ticket account, so an unverified
 *     one would let anybody claim anybody's account.
 *
 * Written on `node:crypto` rather than a JWT library because `apps/web`,
 * `apps/organizer` and the root each resolve their own dependency trees and
 * this file is imported from more than one of them (AGENTS.md gotcha 8).
 */

const GOOGLE_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);
const GOOGLE_CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const CLOCK_SKEW_SECONDS = 60;

export interface GoogleIdentity {
  sub: string;
  email: string;
  name?: string;
  picture?: string;
  /**
   * The Google Workspace domain, when the account belongs to one. Google is
   * the mail host for such an address, so its word on the address is current
   * (the dashboard's Google sign-in relies on this, T578).
   */
  hd?: string;
  /** The `nonce` the web page passed to Google Identity Services, echoed back. */
  nonce?: string;
}

export type GoogleVerifyResult =
  | { ok: true; identity: GoogleIdentity }
  | { ok: false; reason: 'not-configured' | 'invalid-token' | 'email-unverified' };

type Jwk = JsonWebKey & { kid?: string; alg?: string };
export type KeyFetcher = () => Promise<Jwk[]>;

/** The OAuth client ids a token may be addressed to. Comma or space separated. */
export function googleClientIds(raw = process.env.GOOGLE_OAUTH_CLIENT_IDS ?? ''): string[] {
  return raw
    .split(/[\s,]+/)
    .map((s) => s.trim())
    // A placeholder left in an env file must never count as configured.
    .filter((s) => s.length > 0 && !s.startsWith('REPLACE_'));
}

let cache: { keys: Jwk[]; until: number } | null = null;

/** Google's current signing keys, cached per Cache-Control max-age. */
export const fetchGoogleKeys: KeyFetcher = async () => {
  const now = Date.now();
  if (cache && cache.until > now) return cache.keys;
  const res = await fetch(GOOGLE_CERTS_URL);
  if (!res.ok) throw new Error(`Google certs: HTTP ${res.status}`);
  const body = (await res.json()) as { keys?: Jwk[] };
  const maxAge = /max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '')?.[1];
  cache = { keys: body.keys ?? [], until: now + Math.min(Number(maxAge ?? 300), 86_400) * 1000 };
  return cache.keys;
};

function b64urlJson(part: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * The emulator stand-in for Google's sheet, so the sign-in flow can run end to
 * end on simulators with no Google account. Accepted ONLY when all three hold:
 * the Admin SDK is pointed at the Auth emulator (so any token minted is useless
 * against the live project), the server is not a production build, and the
 * switch is set by hand. Shape: `emulator-google.<base64url JSON claims>`.
 */
export function fakeGoogleTokensAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return (
    Boolean(env.FIREBASE_AUTH_EMULATOR_HOST) &&
    env.NODE_ENV !== 'production' &&
    env.GOOGLE_SIGN_IN_ALLOW_FAKE === '1'
  );
}

export const FAKE_TOKEN_PREFIX = 'emulator-google.';

export async function verifyGoogleIdToken(
  token: string,
  opts: { clientIds?: string[]; keys?: KeyFetcher; now?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<GoogleVerifyResult> {
  const env = opts.env ?? process.env;
  if (typeof token !== 'string' || token.length === 0 || token.length > 8192) {
    return { ok: false, reason: 'invalid-token' };
  }

  if (token.startsWith(FAKE_TOKEN_PREFIX)) {
    if (!fakeGoogleTokensAllowed(env)) return { ok: false, reason: 'invalid-token' };
    const claims = b64urlJson(token.slice(FAKE_TOKEN_PREFIX.length));
    return claims ? identityFrom(claims) : { ok: false, reason: 'invalid-token' };
  }

  const clientIds = opts.clientIds ?? googleClientIds(env.GOOGLE_OAUTH_CLIENT_IDS ?? '');
  if (clientIds.length === 0) return { ok: false, reason: 'not-configured' };

  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, reason: 'invalid-token' };
  const header = b64urlJson(parts[0]);
  const claims = b64urlJson(parts[1]);
  if (!header || !claims || header.alg !== 'RS256' || typeof header.kid !== 'string') {
    return { ok: false, reason: 'invalid-token' };
  }

  let keys: Jwk[];
  try {
    keys = await (opts.keys ?? fetchGoogleKeys)();
  } catch {
    return { ok: false, reason: 'invalid-token' };
  }
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) return { ok: false, reason: 'invalid-token' };

  let signed = false;
  try {
    const key = createPublicKey({ key: jwk, format: 'jwk' });
    signed = verifySignature(
      'RSA-SHA256',
      Buffer.from(`${parts[0]}.${parts[1]}`),
      key,
      Buffer.from(parts[2], 'base64url'),
    );
  } catch {
    signed = false;
  }
  if (!signed) return { ok: false, reason: 'invalid-token' };

  const nowSec = Math.floor((opts.now ?? Date.now()) / 1000);
  const aud = claims.aud;
  const audOk = Array.isArray(aud)
    ? aud.some((a) => typeof a === 'string' && clientIds.includes(a))
    : typeof aud === 'string' && clientIds.includes(aud);
  if (
    typeof claims.iss !== 'string' ||
    !GOOGLE_ISSUERS.has(claims.iss) ||
    !audOk ||
    typeof claims.exp !== 'number' ||
    claims.exp + CLOCK_SKEW_SECONDS < nowSec ||
    (typeof claims.iat === 'number' && claims.iat - CLOCK_SKEW_SECONDS > nowSec)
  ) {
    return { ok: false, reason: 'invalid-token' };
  }
  return identityFrom(claims);
}

function identityFrom(claims: Record<string, unknown>): GoogleVerifyResult {
  const sub = claims.sub;
  const email = claims.email;
  if (typeof sub !== 'string' || !sub || typeof email !== 'string' || !email.includes('@')) {
    return { ok: false, reason: 'invalid-token' };
  }
  // Google sends a boolean; some older tokens carry the string "true".
  const verified = claims.email_verified === true || claims.email_verified === 'true';
  if (!verified) return { ok: false, reason: 'email-unverified' };
  return {
    ok: true,
    identity: {
      sub,
      email: email.trim().toLowerCase(),
      name: typeof claims.name === 'string' ? claims.name.slice(0, 120) : undefined,
      picture: typeof claims.picture === 'string' ? claims.picture : undefined,
      ...(typeof claims.hd === 'string' ? { hd: claims.hd.trim().toLowerCase() } : {}),
      ...(typeof claims.nonce === 'string' ? { nonce: claims.nonce } : {}),
    },
  };
}

/** For tests: forget the cached keys. */
export function resetGoogleKeyCache(): void {
  cache = null;
}
