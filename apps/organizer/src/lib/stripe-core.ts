/**
 * The pure half of `stripe.ts`: no client, no environment, so it can be tested.
 */

/**
 * Whether a Stripe key is a live-mode one: a secret key (`sk_live_`) or a
 * restricted key (`rk_live_`). The dashboard holds a restricted key in
 * production, so checking for `sk_live_` alone sent every "Open in Stripe"
 * link to test mode (T582).
 */
export function isLiveStripeKey(key: string | undefined): boolean {
  return /^(sk|rk)_live_/.test((key ?? '').trim());
}

/**
 * The Stripe key that decides whether the dashboard is in live or test mode:
 * `STRIPE_SECRET_KEY` when set, otherwise `STRIPE_DISCOUNTS_KEY`.
 *
 * Production holds only the discounts key (a restricted `rk_live_` key on the
 * same Stripe account), so reading `STRIPE_SECRET_KEY` alone sent every
 * "Open in Stripe" link to test mode (T590). A blank or whitespace-only
 * secret key counts as unset.
 */
export function stripeModeKey(env: Readonly<Record<string, string | undefined>>): string | undefined {
  const secret = env.STRIPE_SECRET_KEY?.trim();
  if (secret) return secret;
  const discounts = env.STRIPE_DISCOUNTS_KEY?.trim();
  return discounts || undefined;
}

/**
 * What the money screens say about Stripe (T599).
 *
 * `none` only when the dashboard holds no Stripe key at all. Production holds
 * just the restricted discounts key, and live sales run through the website,
 * so the screens must say "live" there, not "not connected". `fullKey` says
 * whether `STRIPE_SECRET_KEY` is present: refunds, the balance and payouts
 * need it, and a screen that cannot do one of those says so plainly.
 */
export interface StripeConnection {
  mode: 'none' | 'live' | 'test';
  fullKey: boolean;
}

export function stripeConnection(env: Readonly<Record<string, string | undefined>>): StripeConnection {
  const key = stripeModeKey(env);
  return {
    mode: !key ? 'none' : isLiveStripeKey(key) ? 'live' : 'test',
    fullKey: Boolean(env.STRIPE_SECRET_KEY?.trim()),
  };
}

/** `https://dashboard.stripe.com/` in live mode, `…/test/` otherwise, for any path after it. */
export function stripeDashboardLink(path: string, live: boolean): string {
  return `https://dashboard.stripe.com/${live ? '' : 'test/'}${path.replace(/^\//, '')}`;
}
