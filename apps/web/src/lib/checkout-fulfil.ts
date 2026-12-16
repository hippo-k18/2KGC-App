import 'server-only';

import type Stripe from 'stripe';
import type { WebsiteCheckout } from '@/lib/checkout-source';
import { fulfilOrder, type FulfilOrderResult } from '@/lib/fulfil-order';
import { referralFromMetadata } from '@/lib/referral-capture';
import { stripe } from '@/lib/stripe';
import { merchFromMetadata } from '@/lib/merch';
import { EVENT_ID, applyMerchDiscount, merchPromoItem, type MerchLine } from '@kgc/shared';

interface SessionDetail {
  chargeId?: string;
  promotionCode?: string;
  /** The merch item the session's promo code gives away (T582), when it is a merch code. */
  merchPromoItem?: string;
}

/**
 * The merch lines at the prices actually charged (T582). When the session's
 * code is a merch code (the alumni T-shirt), Stripe's discount came off that
 * item and nothing else, so it is recorded on the shirt line it bought. The
 * ticket's share of the payment, the receipt and the merch totals then all
 * add up. Any other code leaves the lines as priced.
 */
export function chargedMerch(
  merch: MerchLine[],
  session: Pick<Stripe.Checkout.Session, 'total_details'>,
  detail: Pick<SessionDetail, 'promotionCode' | 'merchPromoItem'>,
): MerchLine[] {
  if (!detail.merchPromoItem || merch.length === 0) return merch;
  return applyMerchDiscount(
    merch,
    detail.merchPromoItem,
    session.total_details?.amount_discount ?? 0,
    detail.promotionCode ?? '',
  );
}

/**
 * Fulfil a paid Checkout session that the tickets page started.
 *
 * ── Why the webhook and the return redirect share this ──────────────────────
 *
 * A card purchase reaches us twice: Stripe sends the buyer back to
 * `/checkout/return`, and it delivers `checkout.session.completed` to the
 * webhook on its own schedule, possibly more than once. Either may come first,
 * and the redirect usually does.
 *
 * The redirect used to run a smaller, one-seat fulfilment of its own. On a
 * group purchase that write replaced the order's seat list with the buyer's
 * line, so the webhook that followed found nobody else to register: seats two
 * and up got no ticket and no email, and none of the seats was counted against
 * capacity (T129, 2026-10-04). Two fulfilments that differ is two ways to be
 * right, and only one of them was tested.
 *
 * So both run this, which is `fulfilOrder` with the session's figures. It is
 * idempotent end to end: registrations are keyed by address and seat, capacity
 * moves only for a registration this run created, and each confirmation is
 * claimed on the order before it is sent. Whichever caller is first does the
 * work; the other, and every replay, finds it done.
 *
 * The caller has already checked that the session is paid, has an email, and
 * is ours (`websiteCheckout`). Those checks differ in what they do on failure,
 * a 200 for Stripe and a redirect for the buyer, so they stay with the caller.
 */
export async function fulfilCheckoutSession(input: {
  session: Stripe.Checkout.Session;
  ours: WebsiteCheckout;
  email: string;
  /** Origin for the links in the confirmation emails. */
  origin: string;
}): Promise<FulfilOrderResult> {
  const { session, ours, email, origin } = input;
  const detail = await sessionDetail(session);
  const customer = session.customer;
  const paymentIntent = session.payment_intent;

  return fulfilOrder({
    externalId: session.id,
    email,
    name: session.metadata?.name ?? session.customer_details?.name ?? '',
    buyerName: session.customer_details?.name ?? undefined,
    ticketType: ours.ticketType,
    tierId: ours.tierId,
    amountCents: session.amount_total ?? 0,
    currency: session.currency ?? 'usd',
    // Stripe's own arithmetic, kept rather than recomputed — the dashboard
    // should show the same subtotal and tax the buyer's receipt shows.
    subtotalCents: session.amount_subtotal ?? undefined,
    taxCents: session.total_details?.amount_tax ?? 0,
    discountCents: session.total_details?.amount_discount ?? 0,
    promotionCode: detail.promotionCode,
    /**
     * The tracked link this purchase came through, put into metadata by
     * `startCheckout` and coming back out here — the only way across the Stripe
     * redirect, because the buyer left our origin entirely.
     *
     * Undefined when the buyer arrived directly, which is most of them.
     * Undefined is *unattributed*, not organic: an ad blocker, a cleared
     * cookie, or a link shared onward as plain text all land here too.
     */
    campaignCode: session.metadata?.campaignCode || undefined,
    /**
     * An attendee's invite code and UTMs, put into metadata by `startCheckout`
     * from the cookies the personal link set. Re-validated on the way out;
     * fulfilment ignores a code that does not resolve or is the buyer's own.
     */
    ...referralFromMetadata(session.metadata),
    /**
     * The registration questions, answered on our page before the redirect and
     * held in `pendingAnswers` until now. Claimed inside `fulfilOrder`, so a
     * replay finds nothing there and leaves the answers already on the
     * registration untouched.
     */
    answersRef: session.metadata?.answersRef,
    channel: 'checkout',
    origin,
    stripeCustomerId: typeof customer === 'string' ? customer : (customer?.id ?? undefined),
    stripePaymentIntentId:
      typeof paymentIntent === 'string' ? paymentIntent : (paymentIntent?.id ?? undefined),
    stripeChargeId: detail.chargeId,
    merch: chargedMerch(await merchFromMetadata(session.metadata), session, detail),
    waitlistId: session.metadata?.waitlistId || undefined,
  });
}

/**
 * Everything about a Checkout session the order record wants, fetched in one
 * call.
 *
 * The event payload carries most of it, but not the charge id — that lives two
 * hops away on the payment intent, and it is the id an organizer needs to find
 * the payment in the Stripe dashboard or to issue a refund against it. One
 * retrieve with an expansion beats three round trips, and a failure here is
 * usually survivable: the order simply records less.
 *
 * Not when the session has merch and a discount (T594). Only the expanded
 * promotion code says whether the discount freed a merch item, and without it
 * the shirt would be recorded at full price and the ticket's share of the
 * payment would be short by the shirt. So that case throws before anything is
 * written: the webhook answers 5xx and Stripe redelivers, and the return
 * redirect sends the buyer to "your ticket follows by email". `fulfilOrder`
 * is idempotent, so the retry that succeeds is the only fulfilment.
 */
async function sessionDetail(session: Stripe.Checkout.Session): Promise<SessionDetail> {
  try {
    const full = await stripe().checkout.sessions.retrieve(session.id, {
      expand: ['payment_intent', 'discounts.promotion_code'],
    });
    const pi = full.payment_intent;
    const latest = typeof pi === 'string' ? undefined : pi?.latest_charge;
    const promo = full.discounts?.[0]?.promotion_code;
    const freeItem = promo && typeof promo !== 'string' ? merchPromoItem(promo.metadata, EVENT_ID) : null;

    return {
      chargeId: typeof latest === 'string' ? latest : latest?.id,
      promotionCode: typeof promo === 'string' ? promo : (promo?.code ?? undefined),
      ...(freeItem ? { merchPromoItem: freeItem } : {}),
    };
  } catch (err) {
    console.error('[checkout] could not expand session', session.id, err);
    if ((session.total_details?.amount_discount ?? 0) > 0 && session.metadata?.merchRef) {
      throw new Error(
        `Could not read the discount on checkout session ${session.id}, which has merch; not recording a split that may be wrong`,
        { cause: err },
      );
    }
    return {};
  }
}
