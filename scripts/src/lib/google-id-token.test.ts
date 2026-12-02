import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import {
  FAKE_TOKEN_PREFIX,
  fakeGoogleTokensAllowed,
  googleClientIds,
  verifyGoogleIdToken,
} from './google-id-token.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256' };
const keys = async () => [jwk];

const CLIENT = 'web-client.apps.googleusercontent.com';
const NOW = 1_800_000_000_000;
const nowSec = NOW / 1000;

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');

function token(claims: Record<string, unknown>, opts: { kid?: string; alg?: string; key?: typeof privateKey } = {}) {
  const head = b64({ alg: opts.alg ?? 'RS256', kid: opts.kid ?? 'k1', typ: 'JWT' });
  const body = b64(claims);
  const sig = sign('RSA-SHA256', Buffer.from(`${head}.${body}`), opts.key ?? privateKey).toString('base64url');
  return `${head}.${body}.${sig}`;
}

const good = {
  iss: 'https://accounts.google.com',
  aud: CLIENT,
  sub: '1234567890',
  email: 'Ada@Example.com',
  email_verified: true,
  name: 'Ada Lovelace',
  iat: nowSec - 10,
  exp: nowSec + 3600,
};

const verify = (t: string, env: NodeJS.ProcessEnv = {}) =>
  verifyGoogleIdToken(t, { clientIds: [CLIENT], keys, now: NOW, env });

describe('verifyGoogleIdToken', () => {
  it('accepts a correctly signed token for our client and folds the address to lower case', async () => {
    const r = await verify(token(good));
    expect(r).toEqual({
      ok: true,
      identity: { sub: '1234567890', email: 'ada@example.com', name: 'Ada Lovelace', picture: undefined },
    });
  });

  it('accepts the bare issuer form Google also uses', async () => {
    expect((await verify(token({ ...good, iss: 'accounts.google.com' }))).ok).toBe(true);
  });

  it('refuses a token addressed to somebody else’s client', async () => {
    expect(await verify(token({ ...good, aud: 'other-app.apps.googleusercontent.com' }))).toEqual({
      ok: false,
      reason: 'invalid-token',
    });
  });

  it('refuses a token from another issuer', async () => {
    expect((await verify(token({ ...good, iss: 'https://evil.example' }))).ok).toBe(false);
  });

  it('refuses an expired token, and allows 60 s of clock skew', async () => {
    expect((await verify(token({ ...good, exp: nowSec - 120 }))).ok).toBe(false);
    expect((await verify(token({ ...good, exp: nowSec - 30 }))).ok).toBe(true);
  });

  it('refuses a token issued in the future', async () => {
    expect((await verify(token({ ...good, iat: nowSec + 600 }))).ok).toBe(false);
  });

  it('refuses a token signed by another key', async () => {
    expect((await verify(token(good, { key: other.privateKey }))).ok).toBe(false);
  });

  it('refuses an unknown key id', async () => {
    expect((await verify(token(good, { kid: 'nope' }))).ok).toBe(false);
  });

  it('refuses alg none and HS256 headers', async () => {
    const body = b64(good);
    expect((await verify(`${b64({ alg: 'none', kid: 'k1' })}.${body}.`)).ok).toBe(false);
    expect((await verify(token(good, { alg: 'HS256' }))).ok).toBe(false);
  });

  it('refuses a payload altered after signing', async () => {
    const [h, , s] = token(good).split('.');
    expect((await verify(`${h}.${b64({ ...good, email: 'victim@example.com' })}.${s}`)).ok).toBe(false);
  });

  it('refuses an unverified email, with its own reason', async () => {
    expect(await verify(token({ ...good, email_verified: false }))).toEqual({
      ok: false,
      reason: 'email-unverified',
    });
  });

  it('refuses a token with no email', async () => {
    const { email: _e, ...rest } = good;
    expect((await verify(token(rest))).ok).toBe(false);
  });

  it('says not-configured when no client ids are set, and ignores placeholders', async () => {
    expect(await verifyGoogleIdToken(token(good), { keys, now: NOW, env: {} })).toEqual({
      ok: false,
      reason: 'not-configured',
    });
    expect(googleClientIds('REPLACE_WEB_CLIENT_ID.apps.googleusercontent.com, a.apps, b.apps')).toEqual([
      'a.apps',
      'b.apps',
    ]);
  });

  it('refuses garbage', async () => {
    expect((await verify('not-a-jwt')).ok).toBe(false);
    expect((await verify('')).ok).toBe(false);
    expect((await verify('a.b.c')).ok).toBe(false);
  });
});

describe('emulator stand-in tokens', () => {
  const fake = `${FAKE_TOKEN_PREFIX}${b64({ sub: 'emu-1', email: 'ada@example.com', email_verified: true })}`;
  const emuEnv = { FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9477', GOOGLE_SIGN_IN_ALLOW_FAKE: '1', NODE_ENV: 'development' };

  it('are accepted only with the emulator, a non-production build and the switch all set', async () => {
    expect((await verify(fake, emuEnv)).ok).toBe(true);
    expect(fakeGoogleTokensAllowed(emuEnv)).toBe(true);
  });

  it('are refused in a production build even against the emulator', async () => {
    expect((await verify(fake, { ...emuEnv, NODE_ENV: 'production' })).ok).toBe(false);
  });

  it('are refused without the emulator or without the switch', async () => {
    expect((await verify(fake, { ...emuEnv, FIREBASE_AUTH_EMULATOR_HOST: '' })).ok).toBe(false);
    expect((await verify(fake, { ...emuEnv, GOOGLE_SIGN_IN_ALLOW_FAKE: undefined })).ok).toBe(false);
  });
});
