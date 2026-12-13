import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mintWaitlistToken, readWaitlistToken } from './waitlist-token';
import { mintOrderToken } from './order-token';

const ID = 'wl_0123456789abcdef01234567';

describe('waitlist offer token (T567)', () => {
  const saved = process.env.WEB_ORDER_SECRET;
  beforeEach(() => {
    process.env.WEB_ORDER_SECRET = 'test-secret-0123456789abcdef';
  });
  afterEach(() => {
    process.env.WEB_ORDER_SECRET = saved;
  });

  it('round-trips the row id', () => {
    expect(readWaitlistToken(mintWaitlistToken(ID))).toBe(ID);
  });

  it('refuses a tampered body or signature', () => {
    const t = mintWaitlistToken(ID);
    const [body, sig] = t.split('.');
    const other = Buffer.from(JSON.stringify({ wl: 'wl_ffffffffffffffffffffffff', iat: Date.now() })).toString('base64url');
    expect(readWaitlistToken(`${other}.${sig}`)).toBeNull();
    expect(readWaitlistToken(`${body}.${sig.slice(0, -2)}AA`)).toBeNull();
    expect(readWaitlistToken('')).toBeNull();
    expect(readWaitlistToken('x'.repeat(1000))).toBeNull();
  });

  it('refuses a token older than thirty days', () => {
    const old = mintWaitlistToken(ID, Date.now() - 31 * 24 * 3_600_000);
    expect(readWaitlistToken(old)).toBeNull();
  });

  it('does not accept an order token, though both use the same secret', () => {
    expect(readWaitlistToken(mintOrderToken({ rid: ID }))).toBeNull();
  });

  it('refuses everything when the secret is missing', () => {
    const t = mintWaitlistToken(ID);
    delete process.env.WEB_ORDER_SECRET;
    expect(readWaitlistToken(t)).toBeNull();
  });
});
