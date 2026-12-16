import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  GOOGLE_MESSAGES,
  GOOGLE_NONCE_TTL_MS,
  dashboardGoogleClientIds,
  decideGoogleSignIn,
  googleOwnsAddress,
  mintGoogleNonce,
  readGoogleNonce,
  usedNonceId,
  type GoogleSignInDeps,
} from './google-signin-core';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256' };
const keys = async () => [jwk];

const SECRET = 'a-test-secret-of-enough-length';
const CLIENT = 'web-client.apps.googleusercontent.com';
const NOW = 1_800_000_000_000;
const nowSec = NOW / 1000;
const NONCE = 'nonce-from-this-browser';

const asEnv = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function token(claims: Record<string, unknown>) {
  const head = b64({ alg: 'RS256', kid: 'k1', typ: 'JWT' });
  const body = b64(claims);
  const sig = sign('RSA-SHA256', Buffer.from(`${head}.${body}`), privateKey).toString('base64url');
  return `${head}.${body}.${sig}`;
}

const claims = (over: Record<string, unknown> = {}) => ({
  iss: 'https://accounts.google.com',
  aud: CLIENT,
  sub: '1234567890',
  email: 'crew@gmail.com',
  email_verified: true,
  nonce: NONCE,
  iat: nowSec - 10,
  exp: nowSec + 3600,
  ...over,
});

/** The team: one owner, one active member. Anybody else, or a removed member, is refused. */
const TEAM = new Set(['owner@gmail.com', 'crew@gmail.com', 'chair@knowledgegraph.tech']);

function deps(over: Partial<GoogleSignInDeps> = {}): GoogleSignInDeps {
  return {
    clientIds: [CLIENT],
    nonce: NONCE,
    allowance: async () => true,
    claimNonce: async () => true,
    mayEnter: async (email) => TEAM.has(email),
    keys,
    now: NOW,
    env: asEnv({}),
    ...over,
  };
}

describe('Continue with Google on the dashboard', () => {
  it('lets a team member in with a valid token', async () => {
    expect(await decideGoogleSignIn(token(claims()), deps())).toEqual({ ok: true, email: 'crew@gmail.com' });
  });

  it('lets an owner in, folding the address to lower case', async () => {
    expect(await decideGoogleSignIn(token(claims({ email: 'Owner@Gmail.com' })), deps())).toEqual({
      ok: true,
      email: 'owner@gmail.com',
    });
  });

  it('refuses a stranger with the code form’s message', async () => {
    expect(await decideGoogleSignIn(token(claims({ email: 'stranger@gmail.com' })), deps())).toEqual({
      ok: false,
      error: GOOGLE_MESSAGES.notRecognised,
    });
  });

  it('refuses a removed member, because mayEnter does', async () => {
    const removed = deps({ mayEnter: async (email) => email !== 'crew@gmail.com' && TEAM.has(email) });
    expect(await decideGoogleSignIn(token(claims()), removed)).toEqual({ ok: false, error: GOOGLE_MESSAGES.notRecognised });
  });

  it('refuses an unverified email address', async () => {
    expect(await decideGoogleSignIn(token(claims({ email_verified: false })), deps())).toEqual({
      ok: false,
      error: GOOGLE_MESSAGES.unverified,
    });
  });

  it('refuses a token minted for another client', async () => {
    expect(await decideGoogleSignIn(token(claims({ aud: 'other.apps.googleusercontent.com' })), deps())).toEqual({
      ok: false,
      error: GOOGLE_MESSAGES.failed,
    });
  });

  it('refuses an expired token', async () => {
    expect((await decideGoogleSignIn(token(claims({ exp: nowSec - 3600 })), deps())).ok).toBe(false);
  });

  it('refuses a token whose nonce is not this browser’s', async () => {
    const r1 = await decideGoogleSignIn(token(claims({ nonce: 'somebody-else' })), deps());
    const r2 = await decideGoogleSignIn(token(claims({ nonce: undefined })), deps());
    expect(r1).toEqual({ ok: false, error: GOOGLE_MESSAGES.failed });
    expect(r2).toEqual({ ok: false, error: GOOGLE_MESSAGES.failed });
  });

  it('refuses a nonce already used, so a replayed cookie and token get nowhere (T595)', async () => {
    const used = new Set<string>();
    const claimNonce = async (n: string) => (used.has(n) ? false : (used.add(n), true));
    expect(await decideGoogleSignIn(token(claims()), deps({ claimNonce }))).toEqual({ ok: true, email: 'crew@gmail.com' });
    expect(await decideGoogleSignIn(token(claims()), deps({ claimNonce }))).toEqual({
      ok: false,
      error: GOOGLE_MESSAGES.failed,
    });
  });

  it('refuses when the used-nonce record cannot be written', async () => {
    expect(await decideGoogleSignIn(token(claims()), deps({ claimNonce: async () => false }))).toEqual({
      ok: false,
      error: GOOGLE_MESSAGES.failed,
    });
  });

  it('spends a nonce only for a token that carries it', async () => {
    const spent: string[] = [];
    const claimNonce = async (n: string) => (spent.push(n), true);
    await decideGoogleSignIn(token(claims({ nonce: 'somebody-else' })), deps({ claimNonce }));
    await decideGoogleSignIn(token(claims({ aud: 'other.apps.googleusercontent.com' })), deps({ claimNonce }));
    expect(spent).toEqual([]);
    await decideGoogleSignIn(token(claims()), deps({ claimNonce }));
    expect(spent).toEqual([NONCE]);
  });

  it('refuses when the browser has no live nonce cookie', async () => {
    expect(await decideGoogleSignIn(token(claims()), deps({ nonce: null }))).toEqual({
      ok: false,
      error: GOOGLE_MESSAGES.expired,
    });
  });

  it('stops at the rate limit before it looks at the token', async () => {
    let asked = false;
    const r = await decideGoogleSignIn(
      token(claims()),
      deps({
        allowance: async () => false,
        mayEnter: async () => {
          asked = true;
          return true;
        },
      }),
    );
    expect(r).toEqual({ ok: false, error: GOOGLE_MESSAGES.tooMany });
    expect(asked).toBe(false);
  });

  it('sends a team member at a non-Google domain to the emailed code', async () => {
    expect(await decideGoogleSignIn(token(claims({ email: 'chair@knowledgegraph.tech' })), deps())).toEqual({
      ok: false,
      error: GOOGLE_MESSAGES.useCode,
    });
  });

  it('accepts that member when Google Workspace hosts the domain', async () => {
    expect(
      await decideGoogleSignIn(token(claims({ email: 'chair@knowledgegraph.tech', hd: 'knowledgegraph.tech' })), deps()),
    ).toEqual({ ok: true, email: 'chair@knowledgegraph.tech' });
  });

  it('refuses everything when no client id is configured', async () => {
    expect(await decideGoogleSignIn(token(claims()), deps({ clientIds: [] }))).toEqual({
      ok: false,
      error: GOOGLE_MESSAGES.notConfigured,
    });
  });

  it('refuses a missing or oversized credential', async () => {
    expect((await decideGoogleSignIn(undefined, deps())).ok).toBe(false);
    expect((await decideGoogleSignIn('x'.repeat(9000), deps())).ok).toBe(false);
  });

  it('takes the emulator stand-in only under the www route’s three conditions', async () => {
    const fake = `emulator-google.${b64(claims())}`;
    const devEnv = { FIREBASE_AUTH_EMULATOR_HOST: 'localhost:9578', NODE_ENV: 'test', GOOGLE_SIGN_IN_ALLOW_FAKE: '1' };
    expect((await decideGoogleSignIn(fake, deps({ env: asEnv(devEnv) }))).ok).toBe(true);
    expect((await decideGoogleSignIn(fake, deps({ env: asEnv({ ...devEnv, NODE_ENV: 'production' }) }))).ok).toBe(false);
    expect((await decideGoogleSignIn(fake, deps({ env: asEnv({}) }))).ok).toBe(false);
  });
});

describe('the nonce cookie', () => {
  it('round-trips and expires', () => {
    const { nonce, cookie } = mintGoogleNonce(SECRET, NOW);
    expect(readGoogleNonce(SECRET, cookie, NOW + 1000)).toBe(nonce);
    expect(readGoogleNonce(SECRET, cookie, NOW + GOOGLE_NONCE_TTL_MS + 1)).toBeNull();
  });

  it('cannot be forged for a nonce of the caller’s choosing', () => {
    const { cookie } = mintGoogleNonce(SECRET, NOW);
    const [, until, sig] = cookie.split('.');
    expect(readGoogleNonce(SECRET, `stolen-nonce.${until}.${sig}`, NOW)).toBeNull();
    expect(readGoogleNonce('another-secret-of-enough-len', cookie, NOW)).toBeNull();
    expect(readGoogleNonce(SECRET, undefined, NOW)).toBeNull();
    expect(readGoogleNonce(SECRET, 'junk', NOW)).toBeNull();
  });
});

describe('helpers', () => {
  it('knows which addresses Google hosts', () => {
    expect(googleOwnsAddress('a@gmail.com', undefined)).toBe(true);
    expect(googleOwnsAddress('a@googlemail.com', undefined)).toBe(true);
    expect(googleOwnsAddress('a@example.com', undefined)).toBe(false);
    expect(googleOwnsAddress('a@example.com', 'example.com')).toBe(true);
    expect(googleOwnsAddress('a@example.com', 'other.com')).toBe(false);
  });

  it('reads the client id from the environment and ignores placeholders', () => {
    expect(dashboardGoogleClientIds({ GOOGLE_WEB_CLIENT_ID: ' abc.apps.googleusercontent.com ' })).toEqual([
      'abc.apps.googleusercontent.com',
    ]);
    expect(dashboardGoogleClientIds({ GOOGLE_WEB_CLIENT_ID: 'REPLACE_ME' })).toEqual([]);
    expect(dashboardGoogleClientIds({})).toEqual([]);
  });
});

describe('the used-nonce record', () => {
  it('is keyed by a hash, so its id is no use as a nonce', () => {
    const id = usedNonceId(NONCE);
    expect(id).toMatch(/^dash-google-nonce__[0-9a-f]{64}$/);
    expect(id).not.toContain(NONCE);
    expect(usedNonceId(NONCE)).toBe(id);
    expect(usedNonceId('other')).not.toBe(id);
  });
});
