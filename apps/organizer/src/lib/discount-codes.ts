import 'server-only';

import { FieldValue } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID, MERCH_PICKUP_NOTE, MERCH_PROMO_METADATA_KEY, type MerchItemDoc, type TicketTypeDoc } from '@kgc/shared';
import {
  describeFreeItemCode,
  freeItemCouponParams,
  freeItemPromoMetadata,
  RemakeRefused,
  remakePlan,
  remakeWith,
  type FreeItemTarget,
} from './discount-codes-core';
import { db } from './firestore';
import { discountsStripe as stripe } from './stripe';

/**
 * Discount codes, which live in Stripe rather than in Firestore.
 *
 * ── Why there is no coupon table here ───────────────────────────────────────
 *
 * Checkout is created with `allow_promotion_codes: true`, which means **Stripe
 * validates and applies the code itself**, at the moment of payment, against its
 * own redemption counters and expiry rules. A mirror of those codes in Firestore
 * would be a second source of truth that Stripe never consults — so the only
 * thing it could ever do is disagree, and the way it would disagree is a code
 * this dashboard says is exhausted still working, or vice versa.
 *
 * This module therefore reads Stripe live. It is the one screen in the console
 * that does, and that is the correct trade for the one piece of data Stripe
 * genuinely owns.
 *
 * ── Coupon versus promotion code ────────────────────────────────────────────
 *
 * Stripe splits what an organizer thinks of as one thing into two: a **coupon**
 * is the discount (25% off, or $200 off) and a **promotion code** is the string
 * somebody types (`SPEAKER25`). One coupon can carry several codes. Creating a
 * discount therefore means creating both, which `createDiscountCode` does in one
 * call so the split never leaks into the UI.
 *
 * ⚠️ **On API version `2025-10-29.clover` the coupon sits under `promotion`**,
 * not at the top level: `promotionCode.promotion.coupon`, and on create it is
 * `{ promotion: { type: 'coupon', coupon: id } }`. Older Stripe examples and
 * most of the internet still show the flat `coupon` field, which typechecks as
 * an error here rather than failing at runtime — which is the good outcome, and
 * the reason the API version is pinned rather than left to float.
 */

export interface DiscountCodeRow {
  id: string;
  /** What the buyer types. Stripe upper-cases it. */
  code: string;
  active: boolean;
  /** "25% off" or "$200 off". */
  discount: string;
  /** Redemptions so far, and the cap if there is one. */
  timesRedeemed: number;
  maxRedemptions?: number;
  expiresAt?: string;
  /** Stripe restricts some codes to first-time customers or a minimum spend. */
  restrictions: string[];
  /**
   * The ticket names the code is limited to, or empty for every ticket. A
   * product this event does not recognise is shown by its Stripe id rather
   * than dropped, so a restriction is never hidden.
   */
  appliesTo: string[];
  createdAt: string;
  /** Set on a free-item code (T582) whose amount no longer matches the item's price (T594). */
  warning?: string;
  /** The row offers "Remake code": a live free-item code that no longer matches its item's price (T594). */
  remake?: boolean;
}

function describeCoupon(coupon: {
  percent_off?: number | null;
  amount_off?: number | null;
  currency?: string | null;
}): string {
  if (coupon.percent_off) return `${coupon.percent_off}% off`;
  if (coupon.amount_off) {
    return `${new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: (coupon.currency ?? 'usd').toUpperCase(),
    }).format(coupon.amount_off / 100)} off`;
  }
  return 'no discount';
}

/** Whether a promotion code is this event's: marked `kgcEvent` by `createDiscountCode`. */
export function isKgcCode(p: { metadata?: Record<string, string> | null }): boolean {
  return p.metadata?.kgcEvent === EVENT_ID;
}

/**
 * This event's promotion codes, newest first.
 *
 * ⚠️ The Stripe account is shared with money that is not ticketing (T126), so
 * only codes this dashboard created, marked `kgcEvent`, are listed (T262).
 * Listing the whole account let staff switch off the other business's codes.
 * Every page is read, not just the first 100.
 */
export async function listDiscountCodes(): Promise<DiscountCodeRow[]> {
  const [all, products, merch] = await Promise.all([
    stripe()
      .promotionCodes.list({
        limit: 100,
        expand: ['data.promotion.coupon.applies_to'],
      })
      .autoPagingToArray({ limit: 5000 }),
    productNames(),
    merchTargets(),
  ]);

  // Codes already remade (T594): the old one is off and says what replaced it.
  const remade = new Set(all.map((p) => p.metadata?.kgcRemadeFrom).filter((id): id is string => Boolean(id)));

  return all
    .filter(isKgcCode)
    /*
     * A coupon deleted in Stripe's own dashboard leaves its promotion code
     * behind: Stripe never deletes a promotion code, and keeps listing it with
     * the coupon expanded as `{ deleted: true }`. The code can never be used
     * again, so it is left off this list, which is what deleting it in Stripe
     * means to the person who did it.
     */
    .filter((p) => {
      const raw = p.promotion?.coupon;
      return !(raw && typeof raw !== 'string' && 'deleted' in raw && raw.deleted);
    })
    .map((p) => {
      // Expanded above, so this is a `Coupon` rather than an id string — but a
      // narrow rather than a cast, because an unexpanded response is a bug that
      // should degrade to "unknown discount" instead of throwing on the page.
      const raw = p.promotion?.coupon;
      const coupon = typeof raw === 'string' || !raw ? null : raw;
      const restrictions: string[] = [];
      if (p.restrictions?.first_time_transaction) restrictions.push('first purchase only');
      if (p.restrictions?.minimum_amount) {
        restrictions.push(
          `min ${new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency: (p.restrictions.minimum_amount_currency ?? 'usd').toUpperCase(),
          }).format(p.restrictions.minimum_amount / 100)}`,
        );
      }
      if (coupon?.duration && coupon.duration !== 'once') restrictions.push(coupon.duration);
      if (remade.has(p.id)) restrictions.push('remade at the new price');
      // A product whose tier was deleted from the catalogue (the two retired
      // Workshops bundles, T190) still sits on old coupons. A bare `prod_…` id
      // means nothing to an organizer.
      const appliesTo = [
        ...new Set(
          (coupon?.applies_to?.products ?? []).map((id) => products.get(id) ?? 'a deleted ticket'),
        ),
      ];
      // A free T-shirt (T582) reads as one, not as "$35.00 off a deleted ticket".
      const described = describeFreeItemCode({
        metadata: p.metadata,
        eventId: EVENT_ID,
        amountOffCents: coupon?.amount_off,
        items: merch,
      });
      const free = described && remade.has(p.id) ? { discount: described.discount, appliesTo: described.appliesTo } : described;
      const live = p.active && (coupon?.valid ?? false);

      return {
        id: p.id,
        code: p.code,
        // A code is usable only if both it and its coupon are active — an
        // expired coupon leaves an "active" code that fails at checkout.
        active: live,
        discount: free ? free.discount : coupon ? describeCoupon(coupon) : 'unknown',
        timesRedeemed: p.times_redeemed ?? 0,
        maxRedemptions: p.max_redemptions ?? undefined,
        expiresAt: p.expires_at ? new Date(p.expires_at * 1000).toISOString() : undefined,
        restrictions,
        appliesTo: free ? free.appliesTo : appliesTo,
        createdAt: new Date(p.created * 1000).toISOString(),
        ...(free?.warning ? { warning: free.warning } : {}),
        // Off codes too, so a code left off by a failed remake keeps its button and message (T601).
        ...(free?.remake ? { remake: true } : {}),
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export interface CreateDiscountInput {
  code: string;
  /** Exactly one of these two. */
  percentOff?: number;
  amountOffCents?: number;
  currency: string;
  maxRedemptions?: number;
  expiresAt?: Date;
  /** `ticketTypes` ids the code is limited to. Empty means every ticket. */
  tierIds: string[];
  /**
   * A merch item to give away instead (T582): one free per order at ticket
   * checkout, and one per ticket on the merch page. The discount fields and tiers are then
   * ignored.
   */
  freeItemId?: string;
}

/** This event's merch items, for free-item codes. */
export async function merchTargets(): Promise<FreeItemTarget[]> {
  const snap = await db().collection(COLLECTIONS.merchItems).where('eventId', '==', EVENT_ID).get();
  return snap.docs.map((d) => {
    const m = d.data() as MerchItemDoc;
    return { id: d.id, name: m.name, priceCents: m.priceCents, currency: m.currency || 'usd' };
  });
}

/**
 * The Stripe product a merch item sells as, creating it the first time
 * (T582). The website sells the item as this product from then on, which is
 * what lets a code limited to it match the item's line and nothing else.
 * Idempotent by item id, like a tier's product.
 */
async function ensureMerchProduct(itemId: string): Promise<{ productId: string; item: FreeItemTarget }> {
  const s = stripe();
  const ref = db().collection(COLLECTIONS.merchItems).doc(itemId);
  const m = (await ref.get()).data() as MerchItemDoc | undefined;
  if (!m || m.eventId !== EVENT_ID) throw new Error('That merch item no longer exists.');
  if (!Number.isInteger(m.priceCents) || m.priceCents <= 0) throw new Error(`Give the ${m.name} a price first.`);
  const fields = { name: `KGC 2027 merch: ${m.name}`, description: MERCH_PICKUP_NOTE, tax_code: 'txcd_99999999' };
  let productId = m.stripeProductId;
  if (productId) {
    await s.products.update(productId, { ...fields, active: true });
  } else {
    const product = await s.products.create(
      { ...fields, metadata: { kgcEvent: EVENT_ID, merchItemId: itemId } },
      { idempotencyKey: `kgc-merch-product-${EVENT_ID}-${itemId}` },
    );
    productId = product.id;
    await ref.update({ stripeProductId: productId, updatedAt: FieldValue.serverTimestamp() });
  }
  return { productId, item: { id: itemId, name: m.name, priceCents: m.priceCents, currency: m.currency || 'usd' } };
}

/** Stripe product id → ticket name, for the tiers that have a product. */
async function productNames(): Promise<Map<string, string>> {
  const snap = await db().collection(COLLECTIONS.ticketTypes).where('eventId', '==', EVENT_ID).get();
  const names = new Map<string, string>();
  for (const d of snap.docs) {
    const t = d.data() as TicketTypeDoc;
    if (t.stripeProductId) names.set(t.stripeProductId, t.name);
  }
  return names;
}

/**
 * The Stripe product each tier sells as, creating any that do not exist yet.
 *
 * ── Why a restricted code needs these ───────────────────────────────────────
 *
 * Stripe limits a coupon to tickets by **product id**. The website used to
 * describe each ticket inline at checkout, which makes Stripe mint a fresh
 * product per session, so there was nothing stable a restriction could name.
 * Once a tier has `stripeProductId`, the website sells it as that product and
 * a code limited to it applies to that line only.
 *
 * The idempotency key is the tier id, so two organizers restricting codes to
 * the same tier at the same moment get one product rather than two. The name
 * and tax code are refreshed on every call, so a renamed tier is renamed in
 * Stripe the next time a code is made for it.
 */
async function ensureProducts(tierIds: string[]): Promise<string[]> {
  const s = stripe();
  // One read for every tier, then every tier's Stripe call at once. Done one
  // tier at a time this was two round trips per ticked box, about 0.4s each,
  // and the Create button sat on "Creating in Stripe…" for two seconds.
  const refs = tierIds.map((id) => db().collection(COLLECTIONS.ticketTypes).doc(id));
  const snaps = await db().getAll(...refs);
  return Promise.all(snaps.map(async (snap, i) => {
    const tierId = tierIds[i];
    const ref = refs[i];
    const t = snap.data() as TicketTypeDoc | undefined;
    if (!t || t.eventId !== EVENT_ID) throw new Error(`Unknown ticket ${tierId}.`);
    const fields = {
      name: `KGC 2027: ${t.name}`,
      tax_code: t.taxCode ?? 'txcd_20030000',
      ...(t.tagline ? { description: t.tagline } : {}),
    };
    let productId = t.stripeProductId;
    if (productId) {
      await s.products.update(productId, fields);
    } else {
      const product = await s.products.create(
        { ...fields, metadata: { kgcEvent: EVENT_ID, tierId } },
        { idempotencyKey: `kgc-product-${EVENT_ID}-${tierId}` },
      );
      productId = product.id;
      await ref.update({ stripeProductId: productId, updatedAt: FieldValue.serverTimestamp() });
    }
    return productId;
  }));
}

/**
 * Create a coupon and its promotion code together.
 *
 * `duration: 'once'` on the coupon is deliberate and not configurable here: a
 * conference ticket is a one-off payment, and `repeating` / `forever` are
 * subscription concepts that would do nothing except confuse the screen.
 */
export async function createDiscountCode(input: CreateDiscountInput): Promise<string> {
  const s = stripe();
  if (input.freeItemId) {
    const { productId, item } = await ensureMerchProduct(input.freeItemId);
    const code = input.code.toUpperCase();
    const freeCoupon = await s.coupons.create(freeItemCouponParams(item, productId, code, EVENT_ID));
    const freePromo = await s.promotionCodes.create({
      promotion: { type: 'coupon', coupon: freeCoupon.id },
      code,
      max_redemptions: input.maxRedemptions,
      expires_at: input.expiresAt ? Math.floor(input.expiresAt.getTime() / 1000) : undefined,
      metadata: freeItemPromoMetadata(item.id, EVENT_ID),
    });
    return freePromo.code;
  }
  const products = input.tierIds.length ? await ensureProducts(input.tierIds) : [];

  const coupon = await s.coupons.create({
    duration: 'once',
    name: input.code,
    ...(products.length ? { applies_to: { products } } : {}),
    ...(input.percentOff
      ? { percent_off: input.percentOff }
      : { amount_off: input.amountOffCents, currency: input.currency }),
  });

  const promo = await s.promotionCodes.create({
    promotion: { type: 'coupon', coupon: coupon.id },
    // Stripe upper-cases this itself; doing it here keeps what we store and
    // what an organizer is told to hand out identical.
    code: input.code.toUpperCase(),
    max_redemptions: input.maxRedemptions,
    expires_at: input.expiresAt ? Math.floor(input.expiresAt.getTime() / 1000) : undefined,
    metadata: { kgcEvent: EVENT_ID },
  });

  return promo.code;
}

/**
 * Turn a code off.
 *
 * Deactivated rather than deleted, because Stripe keeps a promotion code
 * attached to every payment that used it — and an order whose discount code no
 * longer exists is an order nobody can explain a year later.
 */
export async function setDiscountCodeActive(id: string, active: boolean): Promise<void> {
  // Never another business's code on the shared account (T262).
  const promo = await stripe().promotionCodes.retrieve(id);
  if (!isKgcCode(promo)) throw new Error('That code was not made for this event, so it was left alone.');
  await stripe().promotionCodes.update(id, { active });
}

/**
 * Remake a free-item code at the item's price now (T594): the same code text,
 * what is left of its cap, the same expiry. See `remakeWith` for the order of
 * the Stripe calls and how a failure is undone. Returns the code.
 */
export async function remakeFreeItemCode(id: string): Promise<string> {
  const s = stripe();
  const p = await s.promotionCodes.retrieve(id, { expand: ['promotion.coupon'] });
  if (!isKgcCode(p)) throw new RemakeRefused('That code was not made for this event, so it was left alone.');
  const raw = p.promotion?.coupon;
  const coupon = typeof raw === 'string' || !raw || ('deleted' in raw && raw.deleted) ? null : raw;
  const view = {
    id: p.id,
    code: p.code,
    active: p.active && (coupon?.valid ?? false),
    metadata: p.metadata ?? null,
    maxRedemptions: p.max_redemptions ?? null,
    timesRedeemed: p.times_redeemed ?? 0,
    expiresAt: p.expires_at ?? null,
    amountOffCents: coupon?.amount_off ?? null,
  };
  const itemId = p.metadata?.[MERCH_PROMO_METADATA_KEY];
  const item = itemId ? (await merchTargets()).find((m) => m.id === itemId) : undefined;
  const plan = remakePlan(view, item, EVENT_ID, Date.now());
  if (!plan.ok) throw new RemakeRefused(plan.error);
  const { productId, item: current } = await ensureMerchProduct(plan.itemId);
  const made = await remakeWith(
    {
      createCoupon: (params) => s.coupons.create(params),
      deleteCoupon: (cid) => s.coupons.del(cid),
      setPromoActive: (pid, active) => s.promotionCodes.update(pid, { active }),
      createPromo: (params) => s.promotionCodes.create(params),
    },
    view,
    plan,
    current,
    productId,
    EVENT_ID,
  );
  return made.code;
}
