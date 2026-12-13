/**
 * The `/api/demo/*` routes on www (T522) use the demo project's admin app and
 * never the live one. The live `db()` and `adminAuth()` are spies that throw,
 * so a route that reached for them fails here. Everything that would write or
 * send is mocked; no emulator, no network.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import { NextRequest } from '../../apps/web/node_modules/next/server.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { registrationId } from '../../scripts/src/lib/ids';

const m = vi.hoisted(() => {
  const demoGet = vi.fn(async () => ({ exists: false, get: (_f: string) => undefined as unknown, data: () => undefined }));
  const demoSet = vi.fn(async () => undefined);
  const demoStore = {
    tag: 'demo-store',
    collection: vi.fn(() => ({ doc: () => ({ get: demoGet, set: demoSet }) })),
  };
  const demoAuthObj = {
    tag: 'demo-auth',
    createCustomToken: vi.fn(async (uid: string) => `token-for-${uid}`),
    getUser: vi.fn(async (uid: string) => ({ uid, email: 'g@example.com', displayName: 'G Person' })),
    verifyIdToken: vi.fn(async () => ({ uid: 'u-demo' })),
  };
  return {
    demoGet,
    demoSet,
    demoStore,
    demoAuthObj,
    takeAllowance: vi.fn(async () => true),
    liveCalls: [] as string[],
    liveDb: vi.fn(() => {
      throw new Error('live db() reached from a demo route');
    }),
    liveAuth: vi.fn(() => {
      throw new Error('live adminAuth() reached from a demo route');
    }),
    demoDb: vi.fn(() => demoStore),
    demoAuth: vi.fn(() => demoAuthObj),
    requestSignInCode: vi.fn(async () => ({ ok: true })),
    consumeSignInCode: vi.fn(async () => ({ ok: true, email: 'a@example.com' })),
    verifySignInCode: vi.fn(),
    signInWithGoogle: vi.fn(async () => ({ ok: true, token: 'g-token', uid: 'u-google', email: 'g@example.com' })),
    signInWithApple: vi.fn(async () => ({
      ok: true,
      token: 'a-token',
      uid: 'u-apple',
      hasTicket: false,
      created: true,
      provenEmail: 'g@example.com',
    })),
    ensureAppAccount: vi.fn(async () => ({ uid: 'u-code', created: true, claimsStamped: true, hasTicket: true })),
    findActiveRegistration: vi.fn(async () => undefined),
    ensureRegistration: vi.fn(async () => ({
      registrationId: 'reg',
      email: 'a@example.com',
      claimCode: 'X',
      created: true,
    })),
    deleteAccountData: vi.fn(async () => ({ users: 1 })),
    uidForDeletion: vi.fn(async () => 'u-del'),
    devAllowed: vi.fn(async () => true),
    forbidden: [] as string[],
  };
});

vi.mock('@/lib/firestore', () => ({ db: m.liveDb, adminAuth: m.liveAuth }));
vi.mock('@/lib/demo-firestore', () => ({ demoDb: m.demoDb, demoAuth: m.demoAuth }));
vi.mock('@kgc/scripts/src/lib/otp-core', () => ({
  requestSignInCode: m.requestSignInCode,
  consumeSignInCode: m.consumeSignInCode,
  verifySignInCode: m.verifySignInCode,
}));
vi.mock('@kgc/scripts/src/lib/google-sign-in', () => ({ signInWithGoogle: m.signInWithGoogle }));
vi.mock('@kgc/scripts/src/lib/apple-sign-in', () => ({ signInWithApple: m.signInWithApple }));
vi.mock('@kgc/scripts/src/lib/app-sign-in', () => ({
  ensureAppAccount: m.ensureAppAccount,
  findActiveRegistration: m.findActiveRegistration,
}));
vi.mock('@kgc/scripts/src/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@kgc/scripts/src/lib/rate-limit')>()),
  takeAllowance: m.takeAllowance,
}));
vi.mock('@kgc/scripts/src/lib/fulfilment', () => ({ ensureRegistration: m.ensureRegistration }));
vi.mock('@/lib/account-deletion-core', () => ({
  deleteAccountData: m.deleteAccountData,
  uidForDeletion: m.uidForDeletion,
}));
vi.mock('@/lib/demo-checkout', () => ({ demoCheckoutAllowed: m.devAllowed }));
// Modules no demo route may load. Each factory records that it was imported.
vi.mock('@kgc/scripts/src/lib/hubspot-sync', () => (m.forbidden.push('hubspot-sync'), {}));
vi.mock('@kgc/scripts/src/lib/hubspot', () => (m.forbidden.push('hubspot'), {}));
vi.mock('@/lib/errors', () => (m.forbidden.push('errors (writes live auditLog)'), {}));
vi.mock('@/lib/registrations', () => (m.forbidden.push('registrations'), {}));
vi.mock('@/lib/fulfil-order', () => (m.forbidden.push('fulfil-order'), {}));
vi.mock('@/lib/stripe', () => (m.forbidden.push('stripe'), {}));
vi.mock('@/lib/app-account', () => (m.forbidden.push('app-account'), {}));

const requestCode = await import('@/app/api/demo/auth/request-code/route');
const verifyCode = await import('@/app/api/demo/auth/verify-code/route');
const google = await import('@/app/api/demo/auth/google/route');
const apple = await import('@/app/api/demo/auth/apple/route');
const devCode = await import('@/app/api/demo/auth/dev-code/route');
const accountDelete = await import('@/app/api/demo/account/delete/route');
const exchange = await import('@/app/api/demo/auth/exchange/route');

function post(pathName: string, body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost:3200${pathName}`, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...headers },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.DEMO_FIREBASE_SERVICE_ACCOUNT = '{"project_id":"kgc-demo-event"}';
  delete process.env.DEMO_GOOGLE_APPLICATION_CREDENTIALS;
  delete process.env.FIRESTORE_EMULATOR_HOST;
});

function expectDemoOnly() {
  expect(m.liveDb).not.toHaveBeenCalled();
  expect(m.liveAuth).not.toHaveBeenCalled();
}

describe('demo routes use the demo admin app', () => {
  it('request-code sends through the demo store', async () => {
    const res = await requestCode.POST(post('/api/demo/auth/request-code', { email: 'a@example.com' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store, max-age=0');
    expect(m.requestSignInCode).toHaveBeenCalledWith(m.demoStore, 'a@example.com', undefined);
    expectDemoOnly();
  });

  it('verify-code consumes in the demo store, gives a Demo pass, and mints a demo token', async () => {
    const res = await verifyCode.POST(post('/api/demo/auth/verify-code', { email: 'a@example.com', code: '123456' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ token: 'token-for-u-code' });
    expect(m.consumeSignInCode.mock.calls[0][0]).toBe(m.demoStore);
    expect(m.findActiveRegistration).toHaveBeenCalledWith(m.demoStore, 'a@example.com');
    expect(m.ensureRegistration).toHaveBeenCalledWith(m.demoStore, {
      email: 'a@example.com',
      name: 'a@example.com',
      ticketType: 'Demo pass',
    });
    // The pass exists before the account is made, so the profile is not appOnly.
    expect(m.ensureRegistration.mock.invocationCallOrder[0]).toBeLessThan(
      m.ensureAppAccount.mock.invocationCallOrder[0],
    );
    expect(m.ensureAppAccount).toHaveBeenCalledWith(m.demoStore, m.demoAuthObj, {
      email: 'a@example.com',
      method: 'code',
    });
    expect(m.demoAuthObj.createCustomToken).toHaveBeenCalledWith('u-code');
    expect(m.verifySignInCode).not.toHaveBeenCalled();
    expectDemoOnly();
  });

  it('verify-code leaves an existing registration alone', async () => {
    m.findActiveRegistration.mockResolvedValueOnce({ status: 'active' } as never);
    const res = await verifyCode.POST(post('/api/demo/auth/verify-code', { email: 'a@example.com', code: '123456' }));
    expect(res.status).toBe(200);
    expect(m.ensureRegistration).not.toHaveBeenCalled();
  });

  it('verify-code passes a wrong code through without making anything', async () => {
    m.consumeSignInCode.mockResolvedValueOnce({ ok: false, reason: 'wrong-code' } as never);
    const res = await verifyCode.POST(post('/api/demo/auth/verify-code', { email: 'a@example.com', code: '000000' }));
    expect(res.status).toBe(400);
    expect(m.ensureAppAccount).not.toHaveBeenCalled();
    expect(m.ensureRegistration).not.toHaveBeenCalled();
  });

  it('google signs in against the demo store and Auth', async () => {
    const res = await google.POST(post('/api/demo/auth/google', { idToken: 'x' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ token: 'g-token' });
    expect(m.signInWithGoogle).toHaveBeenCalledWith(m.demoStore, m.demoAuthObj, 'x', undefined);
    expect(m.ensureRegistration).toHaveBeenCalledWith(m.demoStore, {
      email: 'g@example.com',
      name: 'G Person',
      ticketType: 'Demo pass',
    });
    expect(m.ensureAppAccount).toHaveBeenCalledWith(m.demoStore, m.demoAuthObj, {
      email: 'g@example.com',
      method: 'google',
    });
    expectDemoOnly();
  });

  it('apple signs in against the demo store and Auth, then gives a Demo pass (T553)', async () => {
    const body = { identityToken: 'x', nonce: 'n'.repeat(32) };
    const res = await apple.POST(post('/api/demo/auth/apple', body));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ token: 'a-token', hasTicket: true });
    expect(m.signInWithApple).toHaveBeenCalledWith(m.demoStore, m.demoAuthObj, body, undefined);
    expect(m.ensureRegistration).toHaveBeenCalledWith(m.demoStore, {
      email: 'g@example.com',
      name: 'G Person',
      ticketType: 'Demo pass',
    });
    expect(m.ensureAppAccount).toHaveBeenCalledWith(m.demoStore, m.demoAuthObj, {
      email: 'g@example.com',
      method: 'apple',
    });
    expectDemoOnly();
  });

  // T560 must-fix: the account's stored address is the holder's to change
  // (`accounts:update`), so it must never reach the Demo pass or the step
  // that marks an address verified. Here it has been changed to a victim's.
  it('apple: an Apple refusal (a linked account whose address changed) makes nothing (T560)', async () => {
    m.signInWithApple.mockResolvedValueOnce({ ok: false, reason: 'use-code' } as never);
    const res = await apple.POST(post('/api/demo/auth/apple', { identityToken: 'x', nonce: 'n'.repeat(32) }));
    expect(res.status).toBe(403);
    expect(m.ensureRegistration).not.toHaveBeenCalled();
    expect(m.ensureAppAccount).not.toHaveBeenCalled();
  });

  it('apple: a changed stored address is ignored, only the proven one is used (T560)', async () => {
    m.demoAuthObj.getUser.mockResolvedValueOnce({ uid: 'u-apple', email: 'victim@example.com', displayName: 'V' } as never);
    const res = await apple.POST(post('/api/demo/auth/apple', { identityToken: 'x', nonce: 'n'.repeat(32) }));
    expect(res.status).toBe(200);
    expect(m.ensureRegistration).toHaveBeenCalledWith(m.demoStore, expect.objectContaining({ email: 'g@example.com' }));
    expect(m.ensureAppAccount).toHaveBeenCalledWith(m.demoStore, m.demoAuthObj, { email: 'g@example.com', method: 'apple' });
    expect(JSON.stringify(m.ensureAppAccount.mock.calls)).not.toContain('victim@');
    expect(JSON.stringify(m.ensureRegistration.mock.calls)).not.toContain('victim@');
  });

  it('google: a changed stored address is ignored, only the token address is used (T560)', async () => {
    m.demoAuthObj.getUser.mockResolvedValueOnce({ uid: 'u-google', email: 'victim@example.com', displayName: 'V' } as never);
    const res = await google.POST(post('/api/demo/auth/google', { idToken: 'x' }));
    expect(res.status).toBe(200);
    expect(m.ensureAppAccount).toHaveBeenCalledWith(m.demoStore, m.demoAuthObj, { email: 'g@example.com', method: 'google' });
    expect(JSON.stringify(m.ensureAppAccount.mock.calls)).not.toContain('victim@');
    expect(JSON.stringify(m.ensureRegistration.mock.calls)).not.toContain('victim@');
  });

  it('dev-code reads the demo store, and stays a 404 when the dev gate is shut', async () => {
    const ok = await devCode.GET(new NextRequest('http://localhost:3200/api/demo/auth/dev-code?email=a@example.com'));
    expect(ok.status).toBe(200);
    expect(m.demoStore.collection).toHaveBeenCalled();

    m.devAllowed.mockResolvedValueOnce(false);
    const shut = await devCode.GET(new NextRequest('http://localhost:3200/api/demo/auth/dev-code?email=a@example.com'));
    expect(shut.status).toBe(404);
    expectDemoOnly();
  });

  it('account delete verifies a demo ID token and deletes from the demo project', async () => {
    const res = await accountDelete.POST(post('/api/demo/account/delete', {}, { authorization: 'Bearer abc' }));
    expect(res.status).toBe(200);
    expect(m.demoAuthObj.verifyIdToken).toHaveBeenCalledWith('abc');
    expect(m.deleteAccountData).toHaveBeenCalledWith(m.demoAuthObj, m.demoStore, 'u-demo');
    expectDemoOnly();
  });

  it('account delete by code consumes the code in the demo store', async () => {
    const res = await accountDelete.POST(post('/api/demo/account/delete', { email: 'a@example.com', code: '123456' }));
    expect(res.status).toBe(200);
    expect(m.consumeSignInCode.mock.calls[0][0]).toBe(m.demoStore);
    expect(m.uidForDeletion.mock.calls[0][0]).toBe(m.demoAuthObj);
    expect(m.deleteAccountData).toHaveBeenCalledWith(m.demoAuthObj, m.demoStore, 'u-del');
    expectDemoOnly();
  });

  it('every route answers 503 and touches no store when the demo is not configured', async () => {
    delete process.env.DEMO_FIREBASE_SERVICE_ACCOUNT;
    const responses = await Promise.all([
      requestCode.POST(post('/api/demo/auth/request-code', { email: 'a@example.com' })),
      verifyCode.POST(post('/api/demo/auth/verify-code', { email: 'a@example.com', code: '123456' })),
      google.POST(post('/api/demo/auth/google', { idToken: 'x' })),
      devCode.GET(new NextRequest('http://localhost:3200/api/demo/auth/dev-code?email=a@example.com')),
      accountDelete.POST(post('/api/demo/account/delete', {}, { authorization: 'Bearer abc' })),
      exchange.POST(post('/api/demo/auth/exchange', { idToken: 'x' })),
      apple.POST(post('/api/demo/auth/apple', { identityToken: 'x', nonce: 'n'.repeat(32) })),
    ]);
    expect(responses.map((r) => r.status)).toEqual([503, 503, 503, 503, 503, 503, 503]);
    expect(m.takeAllowance).not.toHaveBeenCalled();
    expect(m.demoDb).not.toHaveBeenCalled();
    expectDemoOnly();
  });

  it('loads no HubSpot, orders, Stripe, fulfilment-of-orders or live-audit module', () => {
    expect(m.forbidden).toEqual([]);
  });
});

describe('exchange: a live ID token in, a demo custom token out', () => {
  const LIVE = 'kgc-conference-app-and-website';
  const DEMO = 'kgc-demo-event';
  const good = {
    uid: 'live-u',
    aud: LIVE,
    iss: `https://securetoken.google.com/${LIVE}`,
    email: 'Live@Example.com',
    email_verified: true,
  };

  /**
   * The live Auth the route gets: verifyIdToken and getUser only. Any other
   * method (createCustomToken, updateUser, setCustomUserClaims...) is recorded
   * and throws, so a write to live fails the test that made it.
   */
  function useLiveAuth(verify: () => Promise<unknown>, user?: Record<string, unknown>) {
    const allowed = {
      verifyIdToken: vi.fn(verify),
      getUser: vi.fn(async (uid: string) => ({ uid, email: 'live@example.com', disabled: false, ...user })),
    };
    const proxy = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop in allowed) return allowed[prop as keyof typeof allowed];
          if (typeof prop !== 'string' || prop === 'then') return undefined;
          m.liveCalls.push(prop);
          throw new Error(`live auth.${prop} reached from the exchange`);
        },
      },
    );
    m.liveAuth.mockImplementation(() => proxy as never);
    return allowed;
  }

  const send = (body: unknown, headers: Record<string, string> = {}) =>
    exchange.POST(post('/api/demo/auth/exchange', body, headers));

  const INVALID = { error: 'invalid-token', message: 'Sign in again to continue.' };

  function expectNothingMade() {
    expect(m.ensureAppAccount).not.toHaveBeenCalled();
    expect(m.ensureRegistration).not.toHaveBeenCalled();
    expect(m.demoAuthObj.createCustomToken).not.toHaveBeenCalled();
    expect(m.demoSet).not.toHaveBeenCalled();
  }

  function expectNoLiveWrites() {
    expect(m.liveDb).not.toHaveBeenCalled();
    expect(m.liveCalls).toEqual([]);
  }

  beforeEach(() => {
    m.liveCalls.length = 0;
    m.liveAuth.mockReset();
    m.liveAuth.mockImplementation(() => {
      throw new Error('live adminAuth() reached from a demo route');
    });
    m.takeAllowance.mockReset();
    m.takeAllowance.mockResolvedValue(true);
    m.demoGet.mockReset();
    m.demoGet.mockResolvedValue({ exists: false, get: () => undefined, data: () => undefined });
  });

  it('verifies against live with revocation on, then makes everything in the demo project', async () => {
    const live = useLiveAuth(async () => good);
    const res = await send({ idToken: 'live-token', profile: { name: 'Ada Lovelace' } }, { 'x-forwarded-for': '203.0.113.9' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ token: 'token-for-u-code' });
    // A custom token: never kept in a URL cache (T564, from T568).
    expect(res.headers.get('cache-control')).toBe('no-store, max-age=0');
    expect(res.headers.get('pragma')).toBe('no-cache');
    expect(live.verifyIdToken).toHaveBeenCalledWith('live-token', true);
    expect(live.getUser).not.toHaveBeenCalled();
    expect(m.ensureRegistration).toHaveBeenCalledWith(m.demoStore, {
      email: 'live@example.com',
      name: 'Ada Lovelace',
      ticketType: 'Demo pass',
    });
    expect(m.ensureAppAccount).toHaveBeenCalledWith(m.demoStore, m.demoAuthObj, {
      email: 'live@example.com',
      method: 'exchange',
      name: 'Ada Lovelace',
    });
    expect(m.demoAuthObj.createCustomToken).toHaveBeenCalledWith('u-code');
    // Both limiters ran against the demo store: the IP first, then the address.
    expect(m.takeAllowance).toHaveBeenCalledTimes(2);
    expect(m.takeAllowance.mock.calls.every((c) => c[0] === m.demoStore)).toBe(true);
    const [ipCheck] = m.takeAllowance.mock.calls[0][1] as { id: string; kind: string }[];
    expect(ipCheck.kind).toBe('demo-exchange-ip');
    expect(ipCheck.id).toMatch(/^lim_demo-exchange_ip_/);
    const [emailCheck] = m.takeAllowance.mock.calls[1][1] as { id: string; kind: string }[];
    expect(emailCheck.kind).toBe('demo-exchange-email');
    expectNoLiveWrites();
  });

  it('uses the no-password method, never code', async () => {
    useLiveAuth(async () => good);
    await send({ idToken: 'live-token' });
    expect(m.ensureAppAccount.mock.calls[0][2]).toEqual({ email: 'live@example.com', method: 'exchange' });
  });

  it.each([
    ['a forged token', Object.assign(new Error('invalid signature'), { code: 'auth/argument-error' })],
    ['an expired token', Object.assign(new Error('expired'), { code: 'auth/id-token-expired' })],
    ['a revoked token', Object.assign(new Error('revoked'), { code: 'auth/id-token-revoked' })],
    ['a demo token (audience mismatch)', Object.assign(new Error(`Firebase ID token has incorrect "aud" claim. Expected "${LIVE}" but got "${DEMO}".`), { code: 'auth/argument-error' })],
    ['a disabled account', Object.assign(new Error('disabled'), { code: 'auth/user-disabled' })],
  ])('refuses %s with one answer, counted against the IP, making nothing', async (_name, err) => {
    useLiveAuth(async () => {
      throw err;
    });
    const res = await send({ idToken: 'bad' }, { 'x-forwarded-for': '203.0.113.9' });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual(INVALID);
    expect(m.takeAllowance).toHaveBeenCalledTimes(1);
    expect((m.takeAllowance.mock.calls[0][1] as { kind: string }[])[0].kind).toBe('demo-exchange-ip');
    expectNothingMade();
    expectNoLiveWrites();
  });

  it.each([
    ['aud is the demo project', { ...good, aud: DEMO }],
    ['iss is the demo project', { ...good, iss: `https://securetoken.google.com/${DEMO}` }],
    ['both are the demo project', { ...good, aud: DEMO, iss: `https://securetoken.google.com/${DEMO}` }],
    ['there is no email', { ...good, email: undefined }],
    ['the email is unverified and the account is not server-made', { ...good, email_verified: false }],
  ])('refuses a token that verifies but where %s', async (_name, decoded) => {
    const live = useLiveAuth(async () => decoded);
    const res = await send({ idToken: 'x' });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual(INVALID);
    expect(live.getUser).not.toHaveBeenCalled();
    expectNothingMade();
    expectNoLiveWrites();
  });

  /** The uid a purchase gives `live@example.com` (`uidForEmail`). */
  const BUYER_UID = registrationId('live@example.com');
  const buyer = { ...good, uid: BUYER_UID, email_verified: false, registered: true };

  it('accepts a purchase-made account (registered claim, unverified flag, derived uid) when live still holds the address', async () => {
    const live = useLiveAuth(async () => buyer);
    const res = await send({ idToken: 'x' });
    expect(res.status).toBe(200);
    expect(live.getUser).toHaveBeenCalledWith(BUYER_UID);
    expectNoLiveWrites();
  });

  it.each([
    ['the address has moved', { email: 'someone-else@example.com' }],
    ['the account is disabled', { disabled: true }],
  ])('refuses that fallback when %s', async (_name, user) => {
    useLiveAuth(async () => buyer, user);
    const res = await send({ idToken: 'x' });
    expect(res.status).toBe(401);
    expectNothingMade();
  });

  /**
   * T530 must-fix: any signed-in account carries `registered`, and can move
   * its own email (unverified) to an address with no live account through
   * the public `accounts:update`. The live record then really does hold the
   * victim's address, so only the uid gives it away.
   */
  it.each([
    ['an app account with an automatic uid', 'Xy7rAnd0mUid'],
    ['a buyer whose uid was derived from their own, different address', registrationId('attacker@example.com')],
  ])('refuses an email changed to someone else\'s address: %s', async (_name, uid) => {
    const live = useLiveAuth(
      async () => ({ ...good, uid, email: 'thomas@knowledgegraph.tech', email_verified: false, registered: true }),
      { email: 'thomas@knowledgegraph.tech' },
    );
    const res = await send({ idToken: 'x' });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual(INVALID);
    expect(live.getUser).not.toHaveBeenCalled();
    expectNothingMade();
    expectNoLiveWrites();
  });

  it('answers 429 before looking at the token when the IP is over its cap', async () => {
    const live = useLiveAuth(async () => good);
    m.takeAllowance.mockResolvedValueOnce(false);
    const res = await send({ idToken: 'x' });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'resource-exhausted', message: 'Too many attempts. Try again later.' });
    expect(live.verifyIdToken).not.toHaveBeenCalled();
    expect(m.liveAuth).not.toHaveBeenCalled();
    expectNothingMade();
  });

  it('answers 429 when the verified address is over its cap', async () => {
    useLiveAuth(async () => good);
    m.takeAllowance.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const res = await send({ idToken: 'x' });
    expect(res.status).toBe(429);
    expectNothingMade();
  });

  it('trims and caps profile fields and drops anything else', async () => {
    useLiveAuth(async () => good);
    const res = await send({
      idToken: 'x',
      profile: {
        name: '  Ada  ',
        title: `  ${'t'.repeat(300)}`,
        company: ' Acme ',
        roles: ['organizer'],
        email: 'evil@example.com',
        visibleInDirectory: true,
      },
      uid: 'someone-else',
      method: 'code',
    });
    expect(res.status).toBe(200);
    expect(m.ensureAppAccount.mock.calls[0][2]).toEqual({ email: 'live@example.com', method: 'exchange', name: 'Ada' });
    expect(m.demoSet).toHaveBeenCalledTimes(1);
    const [written, opts] = m.demoSet.mock.calls[0] as unknown as [Record<string, unknown>, unknown];
    expect(opts).toEqual({ merge: true });
    expect(Object.keys(written).sort()).toEqual(['company', 'title', 'updatedAt']);
    expect(written.title).toBe('t'.repeat(120));
    expect(written.company).toBe('Acme');
  });

  it('never writes over a title or company the person set in the demo', async () => {
    useLiveAuth(async () => good);
    m.demoGet.mockResolvedValue({
      exists: true,
      get: (f: string) => (f === 'title' ? 'My own title' : undefined),
      data: () => ({ title: 'My own title' }),
    });
    await send({ idToken: 'x', profile: { title: 'Live title', company: 'Acme' } });
    const [written] = m.demoSet.mock.calls[0] as unknown as [Record<string, unknown>];
    expect(written.title).toBeUndefined();
    expect(written.company).toBe('Acme');
  });

  it('writes no profile fields when there are none', async () => {
    useLiveAuth(async () => good);
    await send({ idToken: 'x', profile: { title: '   ', company: 42 } });
    expect(m.demoSet).not.toHaveBeenCalled();
  });

  it('answers 400 to a body that is not JSON or has no token, touching nothing', async () => {
    const notJson = new NextRequest('http://localhost:3200/api/demo/auth/exchange', {
      method: 'POST',
      body: '{nope',
      headers: { 'content-type': 'application/json' },
    });
    const responses = [
      await exchange.POST(notJson),
      await send({}),
      await send({ idToken: 42 }),
      await send({ idToken: '' }),
    ];
    expect(responses.map((r) => r.status)).toEqual([400, 400, 400, 400]);
    expect((await responses[0].json()).error).toBe('invalid-argument');
    expect(m.takeAllowance).not.toHaveBeenCalled();
    expect(m.liveAuth).not.toHaveBeenCalled();
    expectNothingMade();
  });

  it('answers OPTIONS with 204', async () => {
    const res = await exchange.OPTIONS(new NextRequest('http://localhost:3200/api/demo/auth/exchange', { method: 'OPTIONS' }));
    expect(res.status).toBe(204);
  });
});

describe('demo route sources', () => {
  const dir = path.resolve(import.meta.dirname, '../../apps/web/src/app/api/demo');
  const files: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = path.join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.ts')) files.push(p);
    }
  };
  walk(dir);

  // Eight since T553 added `auth/apple` (T540 added `zoom/signature`).
  it('finds all eight routes', () => {
    expect(files).toHaveLength(8);
  });

  it.each(files.map((f) => [path.relative(dir, f), f]))('%s never imports the live store', (_rel, file) => {
    const src = readFileSync(file, 'utf8');
    expect(src).not.toMatch(/from '@\/lib\/firestore'/);
    expect(src).not.toMatch(/hubspot|@\/lib\/errors|@\/lib\/registrations|fulfil-order|stripe/i);
    expect(src).toMatch(/from '@\/lib\/demo-firestore'/);
    // The one live read is the exchange's token check, and only there.
    if (!file.includes(`${path.sep}exchange${path.sep}`)) expect(src).not.toMatch(/live-id-token/);
  });

  it('the exchange mints only with the demo Auth, and no route takes a demo token to live', () => {
    const src = readFileSync(path.join(dir, 'auth/exchange/route.ts'), 'utf8');
    expect(src.match(/createCustomToken/g)).toHaveLength(1);
    expect(src).toMatch(/const auth = demoAuth\(\);/);
    expect(src).toMatch(/auth\.createCustomToken\(uid\)/);
    for (const f of files) expect(readFileSync(f, 'utf8')).not.toMatch(/adminAuth|from '@\/lib\/firestore'/);
  });

  it('the live token check reads live Auth only: verifyIdToken and getUser, no store', () => {
    const src = readFileSync(path.resolve(dir, '../../../lib/live-id-token.ts'), 'utf8');
    expect(src).toMatch(/import \{ adminAuth \} from '.\/firestore'/);
    expect(src).not.toMatch(/\bdb\(/);
    const authCalls = [...src.matchAll(/auth\.(\w+)\(/g)].map((x) => x[1]);
    expect(new Set(authCalls)).toEqual(new Set(['verifyIdToken', 'getUser']));
  });
});
