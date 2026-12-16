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

/** `https://dashboard.stripe.com/` in live mode, `…/test/` otherwise, for any path after it. */
export function stripeDashboardLink(path: string, live: boolean): string {
  return `https://dashboard.stripe.com/${live ? '' : 'test/'}${path.replace(/^\//, '')}`;
}
