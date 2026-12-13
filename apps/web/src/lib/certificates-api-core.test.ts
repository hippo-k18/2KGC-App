import { describe, expect, it, vi } from 'vitest';
import { listMyCertificates, type CertificatesApiDeps } from './certificates-api-core';

const cert = (id: string) => ({
  id,
  title: 'Certificate of Attendance',
  kind: 'attendance' as const,
  certificateCode: 'KGC27-AAAA-BBBB',
  issuedAt: '2027-05-07T20:00:00.000Z',
  minutes: 90,
  sessionTitles: ['A', 'B'],
});

function deps(over: Partial<CertificatesApiDeps> = {}): CertificatesApiDeps {
  return {
    verifyIdToken: vi.fn(async () => ({ uid: 'u1', email: 'Ada@Example.com', email_verified: true })),
    registrationsForEmail: vi.fn(async (email: string) => (email === 'ada@example.com' ? [{ id: 'reg_ada' }] : [])),
    certificatesFor: vi.fn(async (rid: string) => (rid === 'reg_ada' ? [cert('attendance__reg_ada')] : [])),
    mintToken: (rid) => `tok-${rid}`,
    origin: 'https://www.example.test',
    ...over,
  };
}

describe('POST /api/certificates (T567)', () => {
  it('refuses without a token or with a bad one', async () => {
    expect((await listMyCertificates(deps(), undefined)).status).toBe(401);
    const bad = deps({ verifyIdToken: async () => Promise.reject(new Error('expired')) });
    expect((await listMyCertificates(bad, 'x')).status).toBe(401);
  });

  it('refuses an account with no verified address', async () => {
    const d = deps({ verifyIdToken: async () => ({ uid: 'u1', email: 'ada@example.com', email_verified: false }) });
    expect((await listMyCertificates(d, 'x')).status).toBe(401);
    const none = deps({ verifyIdToken: async () => ({ uid: 'u1' }) });
    expect((await listMyCertificates(none, 'x')).status).toBe(401);
  });

  it("finds the caller's registration by the token's address, folded to lower case", async () => {
    const d = deps();
    const r = await listMyCertificates(d, 'id-token');
    expect(d.registrationsForEmail).toHaveBeenCalledWith('ada@example.com');
    expect(r).toEqual({
      status: 200,
      body: {
        pageUrl: 'https://www.example.test/certificate/tok-reg_ada',
        certificates: [
          expect.objectContaining({
            id: 'attendance__reg_ada',
            sessionCount: 2,
            downloadUrl: 'https://www.example.test/certificate/tok-reg_ada/attendance__reg_ada',
          }),
        ],
      },
    });
  });

  it('answers an empty list, not an error, for someone with none', async () => {
    const d = deps({ verifyIdToken: async () => ({ uid: 'u2', email: 'bob@example.com', email_verified: true }) });
    expect(await listMyCertificates(d, 'x')).toEqual({ status: 200, body: { certificates: [], pageUrl: null } });
  });

  it('never exposes session titles or the address', async () => {
    const r = await listMyCertificates(deps(), 'x');
    const json = JSON.stringify(r.body);
    expect(json).not.toContain('example.com');
    expect(json).not.toContain('sessionTitles');
  });
});
