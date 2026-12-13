/**
 * Whether sponsors fill in their own details through an onboarding link (T551).
 *
 * Off since 2026-12-12, when the owner asked that the KGC team fill in every
 * sponsor's details instead of the sponsors themselves. Every entry point reads
 * this one constant, the way `INVOICE_PUBLIC` does on the website:
 *
 * - **Dashboard:** Sponsor Manager hides "Invite sponsor", "Invite to update
 *   details", the onboarding links panel, the status tags and the draft review.
 * - **Dashboard server actions:** inviting, a new link, "Email it", stopping a
 *   link and approving a draft all refuse with `SELF_ONBOARDING_OFF_MESSAGE`.
 * - **Email:** `sendSponsorOnboardingLink` never sends.
 * - **www:** `/sponsor-onboarding/{token}` is a 404 for every token, valid or
 *   not, and its save, logo upload and logo removal refuse.
 *
 * Nothing is deleted. Invites, drafts and draft logos stay where they are, and
 * sponsors already approved keep their data. Set this to `true` to bring the
 * whole flow back as it was.
 *
 * A constant rather than an environment variable so the dashboard, the
 * website, the email helper and the tests all read the same value, and so it
 * cannot be switched on by a stray variable on the droplet.
 */
export const SPONSOR_SELF_ONBOARDING = false;

/** What a refused onboarding action says. Plain, for a sponsor manager. */
export const SELF_ONBOARDING_OFF_MESSAGE =
  "Sponsor onboarding links are switched off. The KGC team fills in each sponsor's details on the sponsor's own form in Sponsor Manager.";

/**
 * The refusal, or null when onboarding is on. Takes the flag so the unit tests
 * can check both ways; callers pass `SPONSOR_SELF_ONBOARDING`.
 */
export function selfOnboardingRefusal(enabled: boolean): string | null {
  return enabled ? null : SELF_ONBOARDING_OFF_MESSAGE;
}
