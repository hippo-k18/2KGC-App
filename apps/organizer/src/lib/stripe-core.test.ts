import { describe, expect, it } from 'vitest';
import { isLiveStripeKey, stripeConnection, stripeDashboardLink, stripeModeKey } from './stripe-core';

describe('isLiveStripeKey (T582)', () => {
  it('treats a restricted live key as live, as the dashboard holds one in production', () => {
    expect(isLiveStripeKey('rk_live_abc123')).toBe(true);
    expect(isLiveStripeKey('sk_live_abc123')).toBe(true);
  });

  it('treats test keys, an unset key and anything else as test mode', () => {
    for (const key of ['sk_test_abc', 'rk_test_abc', '', undefined, 'pk_live_abc', 'live_sk_abc', 'whsec_abc']) {
      expect(isLiveStripeKey(key)).toBe(false);
    }
  });

  it('ignores stray whitespace around a pasted key', () => {
    expect(isLiveStripeKey('  rk_live_abc\n')).toBe(true);
  });
});

describe('stripeDashboardLink', () => {
  it('links live payments without /test/ and test payments with it', () => {
    expect(stripeDashboardLink('payments/pi_1', true)).toBe('https://dashboard.stripe.com/payments/pi_1');
    expect(stripeDashboardLink('payments/pi_1', false)).toBe('https://dashboard.stripe.com/test/payments/pi_1');
    expect(stripeDashboardLink('/invoices/in_1', true)).toBe('https://dashboard.stripe.com/invoices/in_1');
  });
});

describe('stripeModeKey (T590)', () => {
  const live = (env: Record<string, string | undefined>) =>
    isLiveStripeKey(stripeModeKey(env));

  // Every combination of the two variables: unset, blank, test, live secret, live restricted.
  const values: (string | undefined)[] = [undefined, '', '   ', 'sk_test_s', 'rk_test_s', 'sk_live_s', 'rk_live_s'];
  const isLive = (v: string | undefined) => /^(sk|rk)_live_/.test(v ?? '');
  const isSet = (v: string | undefined) => Boolean(v?.trim());

  for (const secret of values) {
    for (const discounts of values) {
      const expected = isSet(secret) ? isLive(secret) : isLive(discounts);
      it(`secret=${JSON.stringify(secret)} discounts=${JSON.stringify(discounts)} is ${expected ? 'live' : 'test'}`, () => {
        expect(live({ STRIPE_SECRET_KEY: secret, STRIPE_DISCOUNTS_KEY: discounts })).toBe(expected);
      });
    }
  }

  it('is live in production, which holds only a restricted live discounts key', () => {
    expect(live({ STRIPE_DISCOUNTS_KEY: 'rk_live_abc' })).toBe(true);
    expect(stripeDashboardLink('payments/pi_1', live({ STRIPE_DISCOUNTS_KEY: 'rk_live_abc' }))).toBe(
      'https://dashboard.stripe.com/payments/pi_1',
    );
  });

  it('prefers the secret key when both are set, even if they disagree', () => {
    expect(stripeModeKey({ STRIPE_SECRET_KEY: 'sk_test_a', STRIPE_DISCOUNTS_KEY: 'rk_live_b' })).toBe('sk_test_a');
    expect(stripeModeKey({ STRIPE_SECRET_KEY: 'sk_live_a', STRIPE_DISCOUNTS_KEY: 'rk_test_b' })).toBe('sk_live_a');
  });

  it('falls back to the discounts key when the secret key is unset or blank', () => {
    expect(stripeModeKey({ STRIPE_DISCOUNTS_KEY: 'rk_live_b' })).toBe('rk_live_b');
    expect(stripeModeKey({ STRIPE_SECRET_KEY: '  ', STRIPE_DISCOUNTS_KEY: ' rk_live_b\n' })).toBe('rk_live_b');
  });

  it('is test mode with no Stripe key at all', () => {
    expect(stripeModeKey({})).toBeUndefined();
    expect(live({})).toBe(false);
  });

  it('does not read unrelated keys such as the publishable key', () => {
    expect(live({ STRIPE_PUBLISHABLE_KEY: 'pk_live_x' })).toBe(false);
  });
});

describe('stripeConnection (T599)', () => {
  it('says live in production, which holds only a restricted live discounts key', () => {
    expect(stripeConnection({ STRIPE_DISCOUNTS_KEY: 'rk_live_x' })).toEqual({ mode: 'live', fullKey: false });
  });

  it('says test with only a test discounts key', () => {
    expect(stripeConnection({ STRIPE_DISCOUNTS_KEY: 'rk_test_x' })).toEqual({ mode: 'test', fullKey: false });
  });

  it('reports the full key when the secret key is set', () => {
    expect(stripeConnection({ STRIPE_SECRET_KEY: 'sk_live_x' })).toEqual({ mode: 'live', fullKey: true });
    expect(stripeConnection({ STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_DISCOUNTS_KEY: 'rk_live_x' })).toEqual({
      mode: 'test',
      fullKey: true,
    });
  });

  it('says not connected only when there is no Stripe key at all', () => {
    expect(stripeConnection({})).toEqual({ mode: 'none', fullKey: false });
    expect(stripeConnection({ STRIPE_SECRET_KEY: '  ', STRIPE_DISCOUNTS_KEY: '' })).toEqual({
      mode: 'none',
      fullKey: false,
    });
    expect(stripeConnection({ STRIPE_PUBLISHABLE_KEY: 'pk_live_x' })).toEqual({ mode: 'none', fullKey: false });
  });
});
