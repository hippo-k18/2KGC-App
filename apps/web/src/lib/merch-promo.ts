import 'server-only';

import { COLLECTIONS, EVENT_ID, type OrderDoc } from '@kgc/shared';
import { normaliseEmail } from '@kgc/scripts/src/lib/ids';
import { db } from './firestore';
import { stripe } from './stripe';
import type { PromoCodeView } from './merch-promo-core';

/**
 * Stripe's promotion codes with this code (T582), reduced for
 * `checkMerchPromo`. The account is shared with other business, so these may
 * not be ours; the check keeps only this event's merch codes. Throws when
 * Stripe cannot be reached, and the caller refuses the checkout.
 */
export async function promoCandidates(code: string): Promise<PromoCodeView[]> {
  const list = await stripe().promotionCodes.list({ code, limit: 10, expand: ['data.promotion.coupon'] });
  return list.data.map((p) => {
    const coupon = p.promotion?.coupon;
    const couponValid = Boolean(coupon && typeof coupon !== 'string' && !('deleted' in coupon && coupon.deleted) && coupon.valid);
    return {
      id: p.id,
      code: p.code,
      active: p.active,
      metadata: p.metadata ?? null,
      maxRedemptions: p.max_redemptions ?? null,
      timesRedeemed: p.times_redeemed ?? 0,
      expiresAt: p.expires_at ?? null,
      couponValid,
      amountOffCents: coupon && typeof coupon !== 'string' && !('deleted' in coupon && coupon.deleted) ? (coupon.amount_off ?? null) : null,
    };
  });
}

/**
 * Whether this ticket holder already has a paid order with a line this code
 * paid for. Read by the holder's registration and by their address, as
 * `merchBoughtBy` does. Paid orders only: an unpaid session is covered by the
 * hold in `merch-promo-hold.ts` (T594), and the two together are what make it
 * one free item per ticket on the merch page.
 */
export async function promoUsedByHolder(registrationId: string, email: string, code: string): Promise<boolean> {
  const orders = db().collection(COLLECTIONS.orders);
  const [byEmail, byHolder] = await Promise.all([
    orders.where('email', '==', normaliseEmail(email)).get(),
    orders.where('holderRegistrationId', '==', registrationId).get(),
  ]);
  return [...byEmail.docs, ...byHolder.docs].some((d) => {
    const o = d.data() as OrderDoc;
    if (o.eventId !== EVENT_ID || (o.status !== 'paid' && o.status !== 'partially_refunded')) return false;
    return (o.merch ?? []).some((l) => l.promotionCode === code);
  });
}
