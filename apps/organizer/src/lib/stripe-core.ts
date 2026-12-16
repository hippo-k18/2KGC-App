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

/** `https://dashboard.stripe.com/` in live mode, `…/test/` otherwise, for any path after it. */
export function stripeDashboardLink(path: string, live: boolean): string {
  return `https://dashboard.stripe.com/${live ? '' : 'test/'}${path.replace(/^\//, '')}`;
}
