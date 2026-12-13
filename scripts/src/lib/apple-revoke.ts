import { createPrivateKey, sign as signData } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { APPLE_ISSUER } from './apple-id-token.js';

/**
 * Apple's REST endpoints for an account that signed in with Apple (T553):
 * turn the one-time authorization code from the sign-in into a refresh token,
 * and revoke that token when the person deletes their account (App Store
 * guideline 5.1.1(v): "apps that support Sign in with Apple should use the
 * Sign in with Apple REST API to revoke user tokens").
 *
 * Both calls need a client secret: a short-lived ES256 JWT signed with a Sign
 * in with Apple key (.p8) from the Apple developer portal. Until one is made
 * and its three values are set, `appleRevocationConfig()` is null and
 * everything here is skipped. Sign-in and deletion work either way; only the
 * revocation is missing.
 *
 *   APPLE_SIGN_IN_KEY_ID            the key's 10-character id
 *   APPLE_SIGN_IN_PRIVATE_KEY       the .p8 contents (PEM; `\n` escapes allowed)
 *   APPLE_SIGN_IN_PRIVATE_KEY_FILE  or a path to the .p8 instead
 *   APPLE_SIGN_IN_TEAM_ID           optional, defaults to the KGC team 2CCJX7WC3H
 *
 * The refresh token is stored server-side only (`appleSignIns`), and only so
 * it can be revoked.
 */

const TOKEN_URL = 'https://appleid.apple.com/auth/token';
const REVOKE_URL = 'https://appleid.apple.com/auth/revoke';
const DEFAULT_TEAM_ID = '2CCJX7WC3H';
const TIMEOUT_MS = 8000;

export interface AppleRevocationConfig {
  teamId: string;
  keyId: string;
  privateKeyPem: string;
}

export function appleRevocationConfig(env: NodeJS.ProcessEnv = process.env): AppleRevocationConfig | null {
  const keyId = (env.APPLE_SIGN_IN_KEY_ID ?? '').trim();
  let pem = (env.APPLE_SIGN_IN_PRIVATE_KEY ?? '').replace(/\\n/g, '\n').trim();
  if (!pem && env.APPLE_SIGN_IN_PRIVATE_KEY_FILE) {
    try {
      pem = readFileSync(env.APPLE_SIGN_IN_PRIVATE_KEY_FILE, 'utf8').trim();
    } catch {
      pem = '';
    }
  }
  if (!keyId || !pem || keyId.startsWith('REPLACE_')) return null;
  return { teamId: (env.APPLE_SIGN_IN_TEAM_ID ?? '').trim() || DEFAULT_TEAM_ID, keyId, privateKeyPem: pem };
}

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');

/** The ES256 client secret Apple's token and revoke endpoints ask for. */
export function appleClientSecret(config: AppleRevocationConfig, clientId: string, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const head = b64({ alg: 'ES256', kid: config.keyId });
  const body = b64({ iss: config.teamId, iat, exp: iat + 300, aud: APPLE_ISSUER, sub: clientId });
  const key = createPrivateKey(config.privateKeyPem);
  const sig = signData('SHA256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' });
  return `${head}.${body}.${sig.toString('base64url')}`;
}

export type AppleFetch = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

async function post(
  url: string,
  form: Record<string, string>,
  doFetch: AppleFetch,
): Promise<{ ok: boolean; status: number; json(): Promise<unknown> }> {
  const call = doFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
  });
  const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Apple: timed out')), TIMEOUT_MS));
  return Promise.race([call, timeout]);
}

/** The refresh token for a fresh authorization code, or null. Never throws. */
export async function exchangeAppleCode(
  config: AppleRevocationConfig,
  clientId: string,
  code: string,
  doFetch: AppleFetch = fetch as unknown as AppleFetch,
): Promise<string | null> {
  try {
    const res = await post(
      TOKEN_URL,
      {
        client_id: clientId,
        client_secret: appleClientSecret(config, clientId),
        code,
        grant_type: 'authorization_code',
      },
      doFetch,
    );
    if (!res.ok) return null;
    const body = (await res.json()) as { refresh_token?: unknown };
    return typeof body.refresh_token === 'string' ? body.refresh_token : null;
  } catch {
    return null;
  }
}

/** Revoke a refresh token. True when Apple accepted it. Never throws. */
export async function revokeAppleToken(
  config: AppleRevocationConfig,
  clientId: string,
  refreshToken: string,
  doFetch: AppleFetch = fetch as unknown as AppleFetch,
): Promise<boolean> {
  try {
    const res = await post(
      REVOKE_URL,
      {
        client_id: clientId,
        client_secret: appleClientSecret(config, clientId),
        token: refreshToken,
        token_type_hint: 'refresh_token',
      },
      doFetch,
    );
    return res.ok;
  } catch {
    return false;
  }
}
