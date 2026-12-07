/**
 * `ensureAppAccount`'s password prompt, per sign-in method, against an
 * in-memory store and Auth. The full account flow runs on the emulator in
 * tests/commerce/google-sign-in.test.ts; this pins only which methods leave a
 * new or existing profile asking for a password, including the Demo
 * Conference's `exchange` (T522).
 */
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { describe, expect, it, vi } from 'vitest';

import { ensureAppAccount, type SignInMethod } from './app-sign-in.js';

interface FakeUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  customClaims?: Record<string, unknown>;
  providerData: { providerId: string }[];
}

function fakes(existing?: { user: FakeUser; profile: Record<string, unknown> }) {
  const docs = new Map<string, Record<string, unknown>>();
  if (existing) docs.set(`users/${existing.user.uid}`, { ...existing.profile });
  const users = new Map<string, FakeUser>();
  if (existing) users.set(existing.user.uid, existing.user);

  const notFound = () => Object.assign(new Error('not found'), { code: 'auth/user-not-found' });
  const emptyQuery = { where: () => emptyQuery, limit: () => emptyQuery, get: async () => ({ docs: [] }) };
  const db = {
    collection: (name: string) => ({
      ...emptyQuery,
      doc: (id: string) => {
        const key = `${name}/${id}`;
        return {
          get: async () => ({
            exists: docs.has(key),
            data: () => docs.get(key),
            get: (field: string) => docs.get(key)?.[field],
          }),
          set: vi.fn(async (data: Record<string, unknown>) => void docs.set(key, { ...docs.get(key), ...data })),
          update: vi.fn(async (data: Record<string, unknown>) => void docs.set(key, { ...docs.get(key), ...data })),
        };
      },
    }),
  };
  const auth = {
    getUser: vi.fn(async (uid: string) => {
      const u = users.get(uid);
      if (!u) throw notFound();
      return u;
    }),
    getUserByEmail: vi.fn(async (email: string) => {
      const u = [...users.values()].find((x) => x.email === email);
      if (!u) throw notFound();
      return u;
    }),
    createUser: vi.fn(async (input: { uid?: string; email: string }) => {
      const u: FakeUser = { uid: input.uid ?? 'auto', email: input.email, emailVerified: true, providerData: [] };
      users.set(u.uid, u);
      return u;
    }),
    updateUser: vi.fn(async () => ({})),
    setCustomUserClaims: vi.fn(async () => undefined),
  };
  return { db: db as unknown as Firestore, auth: auth as unknown as Auth & typeof auth, docs };
}

async function newProfile(method: SignInMethod) {
  const f = fakes();
  const { uid, created } = await ensureAppAccount(f.db, f.auth, { email: 'New@Example.com', method, name: 'New Person' });
  return { created, profile: f.docs.get(`users/${uid}`)! };
}

describe('ensureAppAccount password prompt by method', () => {
  it('a brand-new account by code still asks for a password', async () => {
    const { created, profile } = await newProfile('code');
    expect(created).toBe(true);
    expect(profile.mustChangePassword).toBe(true);
    expect(profile.mustSetPassword).toBe(true);
  });

  it.each(['google', 'exchange'] as const)('a brand-new account by %s asks for none', async (method) => {
    const { created, profile } = await newProfile(method);
    expect(created).toBe(true);
    expect(profile.mustChangePassword).toBeUndefined();
    expect(profile.mustSetPassword).toBeUndefined();
    expect(profile.name).toBe('New Person');
    expect(profile.email).toBe('new@example.com');
  });

  it('exchange clears a prompt left by an earlier code sign-in, like Google', async () => {
    const user: FakeUser = {
      uid: 'u1',
      email: 'old@example.com',
      emailVerified: true,
      customClaims: { registered: true, roles: ['attendee'] },
      providerData: [],
    };
    const f = fakes({ user, profile: { email: 'old@example.com', mustChangePassword: true, mustSetPassword: true } });
    await ensureAppAccount(f.db, f.auth, { email: 'old@example.com', method: 'exchange' });
    expect(f.docs.get('users/u1')).toMatchObject({ mustChangePassword: false, mustSetPassword: false });
    expect(f.auth.createUser).not.toHaveBeenCalled();
  });

  it('code leaves an existing prompt as it was', async () => {
    const user: FakeUser = {
      uid: 'u1',
      email: 'old@example.com',
      emailVerified: true,
      customClaims: { registered: true, roles: ['attendee'] },
      providerData: [],
    };
    const f = fakes({ user, profile: { email: 'old@example.com', mustChangePassword: true } });
    await ensureAppAccount(f.db, f.auth, { email: 'old@example.com', method: 'code' });
    expect(f.docs.get('users/u1')?.mustChangePassword).toBe(true);
  });
});
