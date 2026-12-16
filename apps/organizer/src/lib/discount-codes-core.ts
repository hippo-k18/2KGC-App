import { MERCH_PROMO_METADATA_KEY, merchPromoItem } from '@kgc/shared';

/**
 * Free-item promo codes (T582), the pure half: what the dashboard asks Stripe
 * to make, and how it reads one back. See `@kgc/shared` merch.ts for why an
 * amount off limited to the item's product is "one free shirt per order".
 */

export interface FreeItemTarget {
  id: string;
  name: string;
  priceCents: number;
  currency: string;
}

/** Coupon fields for "one free {item}": its price off, on its product only. */
export function freeItemCouponParams(item: FreeItemTarget, productId: string, code: string, eventId: string) {
  return {
    duration: 'once' as const,
    name: code,
    amount_off: item.priceCents,
    currency: item.currency || 'usd',
    applies_to: { products: [productId] },
    metadata: { kgcEvent: eventId, [MERCH_PROMO_METADATA_KEY]: item.id },
  };
}

/** Promotion-code metadata: this event's, and the item it gives away. */
export function freeItemPromoMetadata(itemId: string, eventId: string): Record<string, string> {
  return { kgcEvent: eventId, [MERCH_PROMO_METADATA_KEY]: itemId };
}

/** What a free-item code row says on the list, or null for a ticket code. */
export function describeFreeItemCode(input: {
  metadata: Record<string, string> | null | undefined;
  eventId: string;
  amountOffCents: number | null | undefined;
  items: readonly FreeItemTarget[];
}): { discount: string; appliesTo: string[]; warning?: string; remake?: boolean } | null {
  const itemId = merchPromoItem(input.metadata, input.eventId);
  if (!itemId) return null;
  const item = input.items.find((i) => i.id === itemId);
  const name = item?.name ?? 'a deleted merch item';
  const covers = input.amountOffCents ?? 0;
  const fmt = (cents: number) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: (item?.currency ?? 'usd').toUpperCase() }).format(cents / 100);
  /*
   * Any mismatch, either way (T594). A code above the price still frees one
   * item and no more, because only one unit sells as the item's product, but
   * the list should not show a figure that is no longer the item's price.
   */
  let warning: string | undefined;
  if (item && item.priceCents > 0 && covers < item.priceCents) {
    warning =
      `Covers ${fmt(covers)}, and the ${item.name} now costs ${fmt(item.priceCents)}. ` +
      `The merch page refuses the code, and at ticket checkout buyers pay the difference. Remake the code to give it free again.`;
  } else if (item && item.priceCents > 0 && covers > item.priceCents) {
    warning =
      `Made when the ${item.name} cost ${fmt(covers)}; it now costs ${fmt(item.priceCents)}. ` +
      `Still one free ${item.name} per order. Remake the code to match the new price.`;
  }
  return {
    discount: `One free ${item?.name ?? 'item'}`,
    appliesTo: [`${name} (ticket checkout and merch page)`],
    ...(warning ? { warning, remake: true } : {}),
  };
}

/** A free-item promotion code as `remakeFreeItemCode` reads it. */
export interface FreeItemPromoView {
  id: string;
  code: string;
  active: boolean;
  metadata: Record<string, string> | null;
  maxRedemptions: number | null;
  timesRedeemed: number;
  /** Seconds, as Stripe gives it. */
  expiresAt: number | null;
  amountOffCents: number | null;
}

export type RemakePlan =
  | { ok: true; itemId: string; maxRedemptions?: number; expiresAt?: number; active: boolean }
  | { ok: false; error: string };

/**
 * Whether a free-item code can be remade at the item's price now, and with
 * what (T594). The new code keeps the same text, so what has been announced
 * keeps working, and keeps what is left of the cap and the same expiry, so
 * remaking it never gives away more than the original allowed.
 */
export function remakePlan(promo: FreeItemPromoView, item: FreeItemTarget | undefined, eventId: string, nowMs: number): RemakePlan {
  const itemId = merchPromoItem(promo.metadata, eventId);
  if (!itemId) return { ok: false, error: 'That is not a free-item code for this event.' };
  if (!item || item.id !== itemId) return { ok: false, error: 'The merch item this code gives away no longer exists.' };
  if (!Number.isInteger(item.priceCents) || item.priceCents <= 0) return { ok: false, error: `Give the ${item.name} a price first.` };
  if (promo.amountOffCents === item.priceCents) return { ok: false, error: 'This code already matches the price.' };
  if (promo.expiresAt !== null && promo.expiresAt * 1000 <= nowMs) return { ok: false, error: 'This code has expired.' };
  let maxRedemptions: number | undefined;
  if (promo.maxRedemptions !== null) {
    maxRedemptions = promo.maxRedemptions - promo.timesRedeemed;
    if (maxRedemptions < 1) return { ok: false, error: 'This code is used up, so there is nothing to remake.' };
  }
  return {
    ok: true,
    itemId,
    ...(maxRedemptions !== undefined ? { maxRedemptions } : {}),
    ...(promo.expiresAt !== null ? { expiresAt: promo.expiresAt } : {}),
    active: promo.active,
  };
}

/** A remake refused before anything changed in Stripe: expired, used up, already matching. */
export class RemakeRefused extends Error {}

/** A remake that failed in Stripe. `oldCodeOff`: the old code was left switched off. */
export class RemakeFailed extends Error {
  constructor(
    message: string,
    readonly oldCodeOff: boolean,
    readonly code: string,
  ) {
    super(message);
  }
}

/** The Stripe calls a remake makes, passed in so the order of them is tested. */
export interface RemakeStripe {
  createCoupon(params: ReturnType<typeof freeItemCouponParams>): Promise<{ id: string }>;
  deleteCoupon(id: string): Promise<unknown>;
  setPromoActive(id: string, active: boolean): Promise<unknown>;
  createPromo(params: {
    promotion: { type: 'coupon'; coupon: string };
    code: string;
    active: boolean;
    max_redemptions?: number;
    expires_at?: number;
    metadata: Record<string, string>;
  }): Promise<{ id: string; code: string }>;
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Remake a free-item code at the item's price now: a new coupon, the old code
 * switched off, and a new code with the same text on the new coupon. Stripe
 * allows one active code per text, so the old one goes off first. Any failure
 * is undone as far as Stripe allows: the new coupon deleted, the old code
 * switched back on. If switching it back on fails too, the `RemakeFailed`
 * says the old code is off, so the organizer is told (T601).
 */
export async function remakeWith(
  s: RemakeStripe,
  promo: FreeItemPromoView,
  plan: Extract<RemakePlan, { ok: true }>,
  item: FreeItemTarget,
  productId: string,
  eventId: string,
): Promise<{ id: string; code: string }> {
  let coupon: { id: string };
  try {
    coupon = await s.createCoupon(freeItemCouponParams(item, productId, promo.code, eventId));
  } catch (err) {
    throw new RemakeFailed(messageOf(err), false, promo.code);
  }
  if (promo.active) {
    try {
      await s.setPromoActive(promo.id, false);
    } catch (err) {
      await s.deleteCoupon(coupon.id).catch(() => undefined);
      throw new RemakeFailed(messageOf(err), false, promo.code);
    }
  }
  try {
    return await s.createPromo({
      promotion: { type: 'coupon', coupon: coupon.id },
      code: promo.code,
      active: plan.active,
      ...(plan.maxRedemptions !== undefined ? { max_redemptions: plan.maxRedemptions } : {}),
      ...(plan.expiresAt !== undefined ? { expires_at: plan.expiresAt } : {}),
      metadata: { ...freeItemPromoMetadata(item.id, eventId), kgcRemadeFrom: promo.id },
    });
  } catch (err) {
    const restored = promo.active ? await s.setPromoActive(promo.id, true).then(() => true, () => false) : true;
    await s.deleteCoupon(coupon.id).catch(() => undefined);
    throw new RemakeFailed(messageOf(err), !restored, promo.code);
  }
}

/** What the organizer is told when a remake does not happen (T601). */
export function remakeErrorMessage(err: unknown): string {
  if (err instanceof RemakeRefused) return err.message;
  if (err instanceof RemakeFailed && err.oldCodeOff) {
    return (
      `Stripe refused the new code (${err.message}), and switching the old one back on failed too. ` +
      `${err.code} is now OFF and buyers cannot use it. Turn it on from this list, or try the remake again.`
    );
  }
  return `The code was not remade (${messageOf(err)}). The old code is unchanged.`;
}
