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

const m = vi.hoisted(() => {
  const demoStore = {
    tag: 'demo-store',
    collection: vi.fn(() => ({ doc: () => ({ get: async () => ({ exists: false }) }) })),
  };
  const demoAuthObj = {
    tag: 'demo-auth',
    createCustomToken: vi.fn(async (uid: string) => `token-for-${uid}`),
    getUser: vi.fn(async (uid: string) => ({ uid, email: 'g@example.com', displayName: 'G Person' })),
    verifyIdToken: vi.fn(async () => ({ uid: 'u-demo' })),
  };
  return {
    demoStore,
    demoAuthObj,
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
    signInWithGoogle: vi.fn(async () => ({ ok: true, token: 'g-token', uid: 'u-google' })),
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
vi.mock('@kgc/scripts/src/lib/app-sign-in', () => ({
  ensureAppAccount: m.ensureAppAccount,
  findActiveRegistration: m.findActiveRegistration,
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
const devCode = await import('@/app/api/demo/auth/dev-code/route');
const accountDelete = await import('@/app/api/demo/account/delete/route');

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
    ]);
    expect(responses.map((r) => r.status)).toEqual([503, 503, 503, 503, 503]);
    expect(m.demoDb).not.toHaveBeenCalled();
    expectDemoOnly();
  });

  it('loads no HubSpot, orders, Stripe, fulfilment-of-orders or live-audit module', () => {
    expect(m.forbidden).toEqual([]);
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

  it('finds all five routes', () => {
    expect(files).toHaveLength(5);
  });

  it.each(files.map((f) => [path.relative(dir, f), f]))('%s never imports the live store', (_rel, file) => {
    const src = readFileSync(file, 'utf8');
    expect(src).not.toMatch(/from '@\/lib\/firestore'/);
    expect(src).not.toMatch(/hubspot|@\/lib\/errors|@\/lib\/registrations|fulfil-order|stripe/i);
    expect(src).toMatch(/from '@\/lib\/demo-firestore'/);
  });
});
