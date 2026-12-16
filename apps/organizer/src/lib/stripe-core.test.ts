import { describe, expect, it } from 'vitest';
import { isLiveStripeKey, stripeDashboardLink } from './stripe-core';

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
