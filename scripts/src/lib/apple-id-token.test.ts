import { generateKeyPairSync, sign, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { appleAudiences, hashNonce, verifyAppleIdToken } from './apple-id-token';
import { appleClientSecret, appleRevocationConfig, exchangeAppleCode, revokeAppleToken } from './apple-revoke';
import { appleFullName } from './apple-sign-in';

/** Sign in with Apple's token checks (T553). No network: the keys are made here. */

const AUD = 'tech.knowledgegraph.kgc.preview';
const NONCE = 'raw-nonce-0123456789abcdef';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
const keys = async () => [{ ...publicKey.export({ format: 'jwk' }), kid: 'apple-1' }];
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const NOW = Date.UTC(2026, 11, 12, 12, 0, 0);
const nowSec = Math.floor(NOW / 1000);

function token(
  claims: Record<string, unknown> = {},
  opts: { key?: typeof privateKey; header?: Record<string, unknown> } = {},
) {
  const head = b64({ alg: 'RS256', kid: 'apple-1', ...opts.header });
  const body = b64({
    iss: 'https://appleid.apple.com',
    aud: AUD,
    sub: '001234.abcdef.1234',
    email: 'Ada@Example.com',
    email_verified: 'true',
    nonce: hashNonce(NONCE),
    nonce_supported: true,
    iat: nowSec - 10,
    exp: nowSec + 600,
    ...claims,
  });
  return `${head}.${body}.${sign('RSA-SHA256', Buffer.from(`${head}.${body}`), opts.key ?? privateKey).toString('base64url')}`;
}

const check = (t: string, nonce = NONCE, audiences = [AUD]) => verifyAppleIdToken(t, nonce, { keys, now: NOW, audiences });

describe('verifyAppleIdToken', () => {
  it('accepts a good token and lower-cases the address', async () => {
    const r = await check(token());
    expect(r).toEqual({
      ok: true,
      identity: { sub: '001234.abcdef.1234', aud: AUD, email: 'ada@example.com', emailVerified: true, privateRelay: false },
    });
  });

  it('refuses a forged signature (another key, same kid)', async () => {
    expect(await check(token({}, { key: other.privateKey }))).toEqual({ ok: false, reason: 'invalid-token' });
  });

  it('refuses an altered payload', async () => {
    const [h, , s] = token().split('.');
    const body = b64({ iss: 'https://appleid.apple.com', aud: AUD, sub: 'someone-else', nonce: hashNonce(NONCE), exp: nowSec + 600 });
    expect((await check(`${h}.${body}.${s}`)).ok).toBe(false);
  });

  it('refuses alg none, HS256 and an unknown kid', async () => {
    const body = token().split('.')[1];
    expect((await check(`${b64({ alg: 'none', kid: 'apple-1' })}.${body}.`)).ok).toBe(false);
    expect((await check(token({}, { header: { alg: 'HS256' } }))).ok).toBe(false);
    expect((await check(token({}, { header: { kid: 'nope' } }))).ok).toBe(false);
  });

  it('refuses the wrong audience (a token Apple issued to another app)', async () => {
    expect((await check(token({ aud: 'com.example.other' }))).ok).toBe(false);
    expect((await check(token({ aud: [AUD] }))).ok).toBe(false);
  });

  it('refuses the wrong issuer', async () => {
    expect((await check(token({ iss: 'https://accounts.google.com' }))).ok).toBe(false);
    expect((await check(token({ iss: 'appleid.apple.com' }))).ok).toBe(false);
  });

  it('refuses an expired token and one issued in the future, with 60 s of skew', async () => {
    expect((await check(token({ exp: nowSec - 61 }))).ok).toBe(false);
    expect((await check(token({ exp: nowSec - 30 }))).ok).toBe(true);
    expect((await check(token({ iat: nowSec + 120 }))).ok).toBe(false);
    expect((await check(token({ exp: undefined }))).ok).toBe(false);
  });

  it('refuses a nonce mismatch, a missing nonce and the hash sent as the raw nonce', async () => {
    expect((await check(token(), 'another-raw-nonce-0123456789')).ok).toBe(false);
    expect((await check(token({ nonce: undefined }))).ok).toBe(false);
    expect((await check(token({ nonce: NONCE }))).ok).toBe(false);
    expect((await check(token(), hashNonce(NONCE))).ok).toBe(false);
    expect((await check(token(), '')).ok).toBe(false);
    expect((await check(token(), 'short')).ok).toBe(false);
  });

  it('reports an unverified email as unverified', async () => {
    const r = await check(token({ email_verified: 'false' }));
    expect(r.ok && r.identity.emailVerified).toBe(false);
    const r2 = await check(token({ email_verified: false }));
    expect(r2.ok && r2.identity.emailVerified).toBe(false);
  });

  it('flags a Hide My Email relay by Apple flag or by domain', async () => {
    const byFlag = await check(token({ email: 'x1y2@privaterelay.appleid.com', is_private_email: 'true' }));
    expect(byFlag.ok && byFlag.identity.privateRelay).toBe(true);
    const byDomain = await check(token({ email: 'x1y2@privaterelay.appleid.com' }));
    expect(byDomain.ok && byDomain.identity.privateRelay).toBe(true);
  });

  it('accepts a token with no email, reporting none', async () => {
    const r = await check(token({ email: undefined, email_verified: undefined }));
    expect(r.ok && r.identity.email).toBeUndefined();
    expect(r.ok && r.identity.emailVerified).toBe(false);
  });

  it('refuses garbage and oversized input', async () => {
    expect((await check('')).ok).toBe(false);
    expect((await check('a.b')).ok).toBe(false);
    expect((await check('x'.repeat(9000))).ok).toBe(false);
  });

  it('refuses when Apple keys cannot be fetched', async () => {
    const r = await verifyAppleIdToken(token(), NONCE, {
      keys: async () => {
        throw new Error('down');
      },
      now: NOW,
      audiences: [AUD],
    });
    expect(r.ok).toBe(false);
  });
});

describe('appleAudiences', () => {
  it('defaults to the preview bundle id and ignores placeholders', () => {
    expect(appleAudiences('')).toEqual([AUD]);
    expect(appleAudiences('REPLACE_ME')).toEqual([AUD]);
    expect(appleAudiences(`${AUD}, tech.knowledgegraph.kgc`)).toEqual([AUD, 'tech.knowledgegraph.kgc']);
  });
});

describe('appleFullName', () => {
  it('joins Apple name parts, trims and caps', () => {
    expect(appleFullName({ givenName: 'Ada', middleName: null, familyName: 'Lovelace' })).toBe('Ada Lovelace');
    expect(appleFullName({ givenName: null, familyName: null })).toBeUndefined();
    expect(appleFullName('  Ada \n Lovelace ')).toBe('Ada Lovelace');
    expect(appleFullName('x'.repeat(300))).toHaveLength(120);
    expect(appleFullName(42)).toBeUndefined();
  });
});

describe('Apple revocation (needs the Sign in with Apple key)', () => {
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pem = ec.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();

  it('is off until the key id and key are set', () => {
    expect(appleRevocationConfig({})).toBeNull();
    expect(appleRevocationConfig({ APPLE_SIGN_IN_KEY_ID: 'ABC123DEFG' })).toBeNull();
    const c = appleRevocationConfig({ APPLE_SIGN_IN_KEY_ID: 'ABC123DEFG', APPLE_SIGN_IN_PRIVATE_KEY: pem.replace(/\n/g, '\\n') });
    expect(c?.teamId).toBe('2CCJX7WC3H');
    expect(c?.privateKeyPem).toBe(pem.trim());
  });

  it('signs an ES256 client secret Apple can verify', () => {
    const config = { teamId: '2CCJX7WC3H', keyId: 'ABC123DEFG', privateKeyPem: pem };
    const secret = appleClientSecret(config, AUD, NOW);
    const [h, b, s] = secret.split('.');
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ alg: 'ES256', kid: 'ABC123DEFG' });
    expect(JSON.parse(Buffer.from(b, 'base64url').toString())).toMatchObject({
      iss: '2CCJX7WC3H',
      aud: 'https://appleid.apple.com',
      sub: AUD,
      iat: nowSec,
      exp: nowSec + 300,
    });
    const ok = verify('SHA256', Buffer.from(`${h}.${b}`), { key: ec.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'));
    expect(ok).toBe(true);
  });

  it('exchanges a code and revokes the refresh token, posting form bodies', async () => {
    const config = { teamId: '2CCJX7WC3H', keyId: 'ABC123DEFG', privateKeyPem: pem };
    const calls: { url: string; body: URLSearchParams }[] = [];
    const fake = async (url: string, init: { body: string }) => {
      calls.push({ url, body: new URLSearchParams(init.body) });
      return { ok: true, status: 200, json: async () => ({ refresh_token: 'rt-1' }) };
    };
    expect(await exchangeAppleCode(config, AUD, 'code-1', fake)).toBe('rt-1');
    expect(await revokeAppleToken(config, AUD, 'rt-1', fake)).toBe(true);
    expect(calls[0].url).toBe('https://appleid.apple.com/auth/token');
    expect(calls[0].body.get('grant_type')).toBe('authorization_code');
    expect(calls[0].body.get('code')).toBe('code-1');
    expect(calls[1].url).toBe('https://appleid.apple.com/auth/revoke');
    expect(calls[1].body.get('token')).toBe('rt-1');
    expect(calls[1].body.get('token_type_hint')).toBe('refresh_token');
  });

  it('never throws when Apple refuses or is down', async () => {
    const config = { teamId: '2CCJX7WC3H', keyId: 'ABC123DEFG', privateKeyPem: pem };
    const refuse = async () => ({ ok: false, status: 400, json: async () => ({}) });
    const down = async () => {
      throw new Error('offline');
    };
    expect(await exchangeAppleCode(config, AUD, 'c', refuse)).toBeNull();
    expect(await revokeAppleToken(config, AUD, 't', down)).toBe(false);
  });
});
