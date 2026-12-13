import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CERTIFICATE_TOKEN_TTL_MS, mintCertificateToken, readCertificateToken } from './certificate-token.js';

const SECRET = 'test-secret-for-certificates-0123';

describe('certificate token (T567)', () => {
  const saved = { cert: process.env.WEB_CERTIFICATE_SECRET, order: process.env.WEB_ORDER_SECRET };
  beforeEach(() => {
    process.env.WEB_CERTIFICATE_SECRET = SECRET;
  });
  afterEach(() => {
    process.env.WEB_CERTIFICATE_SECRET = saved.cert;
    process.env.WEB_ORDER_SECRET = saved.order;
    if (saved.cert === undefined) delete process.env.WEB_CERTIFICATE_SECRET;
    if (saved.order === undefined) delete process.env.WEB_ORDER_SECRET;
  });

  it('round-trips the registration id and carries no address', () => {
    const token = mintCertificateToken('reg_abc', 1_000);
    expect(readCertificateToken(token, 2_000)).toEqual({ t: 'cert', rid: 'reg_abc', iat: 1_000 });
    expect(Buffer.from(token.split('.')[0], 'base64url').toString()).not.toContain('@');
  });

  it('refuses a changed body or signature', () => {
    const token = mintCertificateToken('reg_abc', 1_000);
    const [body, sig] = token.split('.');
    const other = Buffer.from(JSON.stringify({ t: 'cert', rid: 'reg_other', iat: 1_000 })).toString('base64url');
    expect(readCertificateToken(`${other}.${sig}`, 2_000)).toBeNull();
    expect(readCertificateToken(`${body}.${sig.slice(0, -2)}xx`, 2_000)).toBeNull();
    expect(readCertificateToken('garbage', 2_000)).toBeNull();
    expect(readCertificateToken('', 2_000)).toBeNull();
  });

  it('refuses a token of another family signed with the same key', () => {
    const body = Buffer.from(JSON.stringify({ t: 'exh', rid: 'reg_abc', iat: 1_000 })).toString('base64url');
    const sig = createHmac('sha256', SECRET).update(body).digest('base64url');
    expect(readCertificateToken(`${body}.${sig}`, 2_000)).toBeNull();
  });

  it('expires after 400 days', () => {
    const token = mintCertificateToken('reg_abc', 0);
    expect(readCertificateToken(token, CERTIFICATE_TOKEN_TTL_MS - 1)).not.toBeNull();
    expect(readCertificateToken(token, CERTIFICATE_TOKEN_TTL_MS + 1)).toBeNull();
  });

  it('does not verify under a different secret', () => {
    const token = mintCertificateToken('reg_abc', 1_000);
    process.env.WEB_CERTIFICATE_SECRET = 'another-secret-entirely-0123456';
    expect(readCertificateToken(token, 2_000)).toBeNull();
  });

  it('falls back to WEB_ORDER_SECRET and refuses to run with neither', () => {
    delete process.env.WEB_CERTIFICATE_SECRET;
    process.env.WEB_ORDER_SECRET = SECRET;
    expect(readCertificateToken(mintCertificateToken('reg_abc', 1_000), 2_000)?.rid).toBe('reg_abc');
    delete process.env.WEB_ORDER_SECRET;
    expect(() => mintCertificateToken('reg_abc')).toThrow(/WEB_CERTIFICATE_SECRET/);
  });
});
