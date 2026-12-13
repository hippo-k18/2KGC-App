/**
 * The live Sign in with Apple routes on www (T553): `/api/auth/apple` and
 * `/api/auth/apple/link`, loaded as the website loads them. The rules are in
 * `apple-sign-in.ts` and pinned on the emulator in
 * `tests/commerce/apple-sign-in.test.ts`; this checks the wiring: which
 * caller the link route believes, and the status each outcome gets.
 */
import { NextRequest } from '../../apps/web/node_modules/next/server.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => {
  const liveAuth = { verifyIdToken: vi.fn(async (_t: string, _r?: boolean) => ({ uid: 'u-apple' })) };
  return {
    liveStore: { tag: 'live-store' },
    liveAuth,
    signInWithApple: vi.fn(async (): Promise<unknown> => ({ ok: true, token: 't', uid: 'u', hasTicket: false, created: true })),
    linkAppleTicket: vi.fn(async (): Promise<unknown> => ({ ok: true, token: 't2', uid: 'u2', hasTicket: true })),
  };
});

vi.mock('@/lib/firestore', () => ({ db: () => m.liveStore, adminAuth: () => m.liveAuth }));
vi.mock('@kgc/scripts/src/lib/apple-sign-in', () => ({
  signInWithApple: m.signInWithApple,
  linkAppleTicket: m.linkAppleTicket,
}));

const signIn = await import('@/app/api/auth/apple/route');
const link = await import('@/app/api/auth/apple/link/route');

function post(pathName: string, body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost:3200${pathName}`, {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...headers },
  });
}

beforeEach(() => vi.clearAllMocks());

describe('POST /api/auth/apple', () => {
  it('passes the body through and answers the token and ticket state', async () => {
    const body = { identityToken: 'x', nonce: 'n'.repeat(32), fullName: { givenName: 'Ada' } };
    const res = await signIn.POST(post('/api/auth/apple', body, { 'x-forwarded-for': '1.2.3.4' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ token: 't', hasTicket: false });
    expect(m.signInWithApple).toHaveBeenCalledWith(m.liveStore, m.liveAuth, body, '1.2.3.4');
    // A sign-in token: never stored by a URL cache (T564).
    expect(res.headers.get('cache-control')).toBe('no-store, max-age=0');
    expect(res.headers.get('pragma')).toBe('no-cache');
  });

  it.each([
    ['invalid-argument', 400],
    ['invalid-token', 401],
    ['email-unverified', 403],
    ['use-code', 403],
    ['resource-exhausted', 429],
  ])('answers %s with %i', async (reason, status) => {
    m.signInWithApple.mockResolvedValueOnce({ ok: false, reason });
    const res = await signIn.POST(post('/api/auth/apple', { identityToken: 'x', nonce: 'y' }));
    expect(res.status).toBe(status);
    expect((await res.json()).error).toBe(reason);
  });

  it('treats a body that is not JSON as empty', async () => {
    m.signInWithApple.mockResolvedValueOnce({ ok: false, reason: 'invalid-argument' });
    const res = await signIn.POST(post('/api/auth/apple', 'not json'));
    expect(res.status).toBe(400);
    expect(m.signInWithApple).toHaveBeenCalledWith(m.liveStore, m.liveAuth, {}, undefined);
  });
});

describe('POST /api/auth/apple/link', () => {
  it('takes the caller from a verified ID token, with revocation on', async () => {
    const res = await link.POST(
      post('/api/auth/apple/link', { email: 't@example.com', code: '123456' }, { authorization: 'Bearer good' }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ token: 't2', hasTicket: true });
    expect(m.liveAuth.verifyIdToken).toHaveBeenCalledWith('good', true);
    expect(m.linkAppleTicket).toHaveBeenCalledWith(m.liveStore, m.liveAuth, 'u-apple', 't@example.com', '123456', undefined);
  });

  it('passes no caller when there is no bearer or it does not verify, and never a uid from the body', async () => {
    m.linkAppleTicket.mockResolvedValue({ ok: false, reason: 'unauthenticated' });
    const none = await link.POST(post('/api/auth/apple/link', { email: 't@example.com', code: '123456', uid: 'u-victim' }));
    expect(none.status).toBe(401);
    expect(m.linkAppleTicket).toHaveBeenLastCalledWith(m.liveStore, m.liveAuth, null, 't@example.com', '123456', undefined);

    m.liveAuth.verifyIdToken.mockRejectedValueOnce(new Error('forged'));
    const forged = await link.POST(
      post('/api/auth/apple/link', { email: 't@example.com', code: '123456' }, { authorization: 'Bearer forged' }),
    );
    expect(forged.status).toBe(401);
    expect(m.linkAppleTicket).toHaveBeenLastCalledWith(m.liveStore, m.liveAuth, null, 't@example.com', '123456', undefined);
    m.linkAppleTicket.mockReset();
  });

  it.each([
    ['not-apple', 403],
    ['wrong-code', 400],
    ['no-code', 400],
    ['expired', 400],
    ['exhausted', 429],
    ['resource-exhausted', 429],
  ])('answers %s with %i', async (reason, status) => {
    m.linkAppleTicket.mockResolvedValueOnce({ ok: false, reason });
    const res = await link.POST(post('/api/auth/apple/link', { email: 'a@b.co', code: '1' }, { authorization: 'Bearer good' }));
    expect(res.status).toBe(status);
  });

  it('answers 400 to a body that is not JSON, linking nothing', async () => {
    const res = await link.POST(post('/api/auth/apple/link', 'nope', { authorization: 'Bearer good' }));
    expect(res.status).toBe(400);
    expect(m.linkAppleTicket).not.toHaveBeenCalled();
  });
});
