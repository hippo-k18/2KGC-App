import { merchPromoItem, type MerchItem, type MerchLine } from '@kgc/shared';

/**
 * A promo code typed on the merch page (T582), checked before Stripe sees it.
 *
 * The ticket checkout leaves codes to Stripe's own box. The merch page cannot:
 * with that box on, a code made for "every ticket" (no product named) would
 * come off merch too, and a 100% speaker code would hand out free shirts. So
 * the merch page takes a code in its own field, accepts only this event's
 * merch codes (`kgcFreeItem` in the promotion code's metadata), and attaches
 * it to the session itself. Stripe still enforces the code's cap and expiry
 * when the session is made.
 */

/** A Stripe promotion code, reduced to what the check reads. */
export interface PromoCodeView {
  id: string;
  code: string;
  active: boolean;
  metadata: Record<string, string> | null;
  maxRedemptions: number | null;
  timesRedeemed: number;
  /** Seconds, as Stripe gives it. */
  expiresAt: number | null;
  /** The coupon behind it is still usable. */
  couponValid: boolean;
  /** The coupon's amount off, in minor units, or null when it is not an amount off. */
  amountOffCents: number | null;
}

export type MerchPromoCheck =
  | { ok: true; promoId: string; code: string; itemId: string }
  | { ok: false; error: string; stale?: { promoId: string; itemId: string; amountOffCents: number; priceCents: number } };

export const MERCH_PROMO_UNKNOWN = 'That code does not work for merch. Check it and try again. Nothing was charged.';
export const MERCH_PROMO_SPENT = 'That code has expired or has been used up. Nothing was charged.';
export const MERCH_PROMO_STALE =
  'That code needs updating before it can be used, and we have told the organizers. Nothing was charged. Please try again later.';

/** What a buyer typed, as Stripe stores codes: trimmed and upper case. Empty for none. */
export function typedPromoCode(raw: unknown): string {
  return String(raw ?? '').trim().toUpperCase().slice(0, 64);
}

export function checkMerchPromo(input: {
  typed: string;
  /** Stripe's promotion codes with this code, from any business on the account. */
  candidates: readonly PromoCodeView[];
  merch: readonly MerchLine[];
  items: readonly MerchItem[];
  eventId: string;
  nowMs: number;
  /** This ticket has already had the item free with this code. */
  alreadyUsed: boolean;
}): MerchPromoCheck {
  const ours = input.candidates.filter(
    (p) => p.code.toUpperCase() === input.typed && merchPromoItem(p.metadata, input.eventId),
  );
  if (ours.length === 0) return { ok: false, error: MERCH_PROMO_UNKNOWN };
  const usable = ours.find(
    (p) =>
      p.active &&
      p.couponValid &&
      (p.expiresAt === null || p.expiresAt * 1000 > input.nowMs) &&
      (p.maxRedemptions === null || p.timesRedeemed < p.maxRedemptions),
  );
  if (!usable) return { ok: false, error: MERCH_PROMO_SPENT };
  const itemId = merchPromoItem(usable.metadata, input.eventId)!;
  const name = input.items.find((i) => i.id === itemId)?.name ?? 'item';
  if (!input.merch.some((l) => l.itemId === itemId && l.quantity > 0)) {
    return { ok: false, error: `That code is for one free ${name}. Add one to your order to use it.` };
  }
  /*
   * The item's price has gone up since the code was made, so the code no
   * longer covers one (T594). Refused rather than charging the difference for
   * something the buyer was told is free; the caller tells the organizers,
   * whose Discount Codes list offers to remake the code. A price that went
   * down is fine: only one unit sells as the item's product, so the code
   * frees one item and the rest of its amount goes unused.
   */
  const item = input.items.find((i) => i.id === itemId);
  if (item && usable.amountOffCents !== null && usable.amountOffCents < item.priceCents) {
    return {
      ok: false,
      error: MERCH_PROMO_STALE,
      stale: { promoId: usable.id, itemId, amountOffCents: usable.amountOffCents, priceCents: item.priceCents },
    };
  }
  if (input.alreadyUsed) {
    return { ok: false, error: `Your ticket has already had a free ${name} with that code. Nothing was charged.` };
  }
  return { ok: true, promoId: usable.id, code: usable.code.toUpperCase(), itemId };
}
