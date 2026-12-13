import { createHash, createPublicKey, timingSafeEqual, verify as verifySignature, type JsonWebKey } from 'node:crypto';

/**
 * Verifies a Sign in with Apple identity token from the app (T553).
 *
 * The app gets the token from Apple's native sheet and posts it to
 * `/api/auth/apple` with the raw nonce it made. Nothing in the token is
 * trusted until this has checked:
 *
 *   - the RS256 signature, against Apple's published keys
 *     (https://appleid.apple.com/auth/keys, cached);
 *   - `iss` is `https://appleid.apple.com`;
 *   - `aud` is one of OUR bundle ids (`APPLE_AUDIENCES`, default
 *     `tech.knowledgegraph.kgc.preview`), so a token Apple issued to another
 *     app cannot be replayed here;
 *   - `exp` has not passed and `iat` is not in the future (60 s of skew);
 *   - `nonce` is the SHA-256 (hex) of the raw nonce the app sent with it. The
 *     app hands Apple only the hash, so a token lifted from one request cannot
 *     be presented without the raw value that only that request had.
 *
 * The email is reported with Apple's own flags rather than refused here:
 * whether an address may link to an account is decided by the caller
 * (`apple-sign-in.ts`), because an Apple identity already linked to an
 * account needs no address at all.
 *
 * Written on `node:crypto` for the same reason as `google-id-token.ts`: this
 * file is imported from more than one dependency tree (AGENTS.md gotcha 8).
 */

export const APPLE_ISSUER = 'https://appleid.apple.com';
const APPLE_KEYS_URL = 'https://appleid.apple.com/auth/keys';
const CLOCK_SKEW_SECONDS = 60;
/** The app's bundle id today. Add the store app's id to APPLE_AUDIENCES when it ships. */
export const DEFAULT_APPLE_AUDIENCES = ['tech.knowledgegraph.kgc.preview'];
/** Hide My Email addresses end with this. */
export const APPLE_RELAY_DOMAIN = '@privaterelay.appleid.com';

export interface AppleIdentity {
  sub: string;
  /** The bundle id the token was issued to. */
  aud: string;
  /** Lower-cased. Absent when Apple sent none. */
  email?: string;
  emailVerified: boolean;
  /** A Hide My Email relay address. */
  privateRelay: boolean;
}

export type AppleVerifyResult = { ok: true; identity: AppleIdentity } | { ok: false; reason: 'invalid-token' };

type Jwk = JsonWebKey & { kid?: string; alg?: string };
export type AppleKeyFetcher = () => Promise<Jwk[]>;

/** The bundle ids a token may be addressed to. Comma or space separated; unset means the default. */
export function appleAudiences(raw = process.env.APPLE_AUDIENCES ?? ''): string[] {
  const list = raw
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !s.startsWith('REPLACE_'));
  return list.length > 0 ? list : [...DEFAULT_APPLE_AUDIENCES];
}

let cache: { keys: Jwk[]; until: number } | null = null;

/** Apple's current signing keys, cached per Cache-Control (5 minutes to a day). */
export const fetchAppleKeys: AppleKeyFetcher = async () => {
  const now = Date.now();
  if (cache && cache.until > now) return cache.keys;
  const res = await fetch(APPLE_KEYS_URL);
  if (!res.ok) throw new Error(`Apple keys: HTTP ${res.status}`);
  const body = (await res.json()) as { keys?: Jwk[] };
  const maxAge = /max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '')?.[1];
  cache = { keys: body.keys ?? [], until: now + Math.min(Math.max(Number(maxAge ?? 300), 300), 86_400) * 1000 };
  return cache.keys;
};

/** For tests: forget the cached keys. */
export function resetAppleKeyCache(): void {
  cache = null;
}

/** SHA-256 of the raw nonce, hex, as the app hands it to Apple. */
export function hashNonce(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

function b64urlJson(part: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Apple sends these flags as booleans or as the strings "true"/"false". */
const flag = (v: unknown) => v === true || v === 'true';

function sameString(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function verifyAppleIdToken(
  token: string,
  rawNonce: string,
  opts: { audiences?: string[]; keys?: AppleKeyFetcher; now?: number } = {},
): Promise<AppleVerifyResult> {
  const bad: AppleVerifyResult = { ok: false, reason: 'invalid-token' };
  if (typeof token !== 'string' || token.length === 0 || token.length > 8192) return bad;
  if (typeof rawNonce !== 'string' || rawNonce.length < 16 || rawNonce.length > 256) return bad;

  const parts = token.split('.');
  if (parts.length !== 3) return bad;
  const header = b64urlJson(parts[0]);
  const claims = b64urlJson(parts[1]);
  if (!header || !claims || header.alg !== 'RS256' || typeof header.kid !== 'string') return bad;

  let keys: Jwk[];
  try {
    keys = await (opts.keys ?? fetchAppleKeys)();
  } catch {
    return bad;
  }
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) return bad;

  let signed = false;
  try {
    const key = createPublicKey({ key: jwk, format: 'jwk' });
    signed = verifySignature('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'));
  } catch {
    signed = false;
  }
  if (!signed) return bad;

  const audiences = opts.audiences ?? appleAudiences();
  const nowSec = Math.floor((opts.now ?? Date.now()) / 1000);
  const aud = claims.aud;
  if (
    claims.iss !== APPLE_ISSUER ||
    typeof aud !== 'string' ||
    !audiences.includes(aud) ||
    typeof claims.exp !== 'number' ||
    claims.exp + CLOCK_SKEW_SECONDS < nowSec ||
    (typeof claims.iat === 'number' && claims.iat - CLOCK_SKEW_SECONDS > nowSec) ||
    typeof claims.nonce !== 'string' ||
    !sameString(claims.nonce, hashNonce(rawNonce)) ||
    typeof claims.sub !== 'string' ||
    claims.sub.length === 0 ||
    claims.sub.length > 256
  ) {
    return bad;
  }

  const email =
    typeof claims.email === 'string' && claims.email.includes('@') ? claims.email.trim().toLowerCase() : undefined;
  return {
    ok: true,
    identity: {
      sub: claims.sub,
      aud,
      ...(email ? { email } : {}),
      emailVerified: Boolean(email) && flag(claims.email_verified),
      privateRelay: flag(claims.is_private_email) || Boolean(email?.endsWith(APPLE_RELAY_DOMAIN)),
    },
  };
}
