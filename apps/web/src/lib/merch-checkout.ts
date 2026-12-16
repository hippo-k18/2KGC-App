import 'server-only';

import { randomBytes } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import {
  COLLECTIONS,
  EVENT_ID,
  MERCH_PICKUP_NOTE,
  merchLineLabel,
  merchStripeUnits,
  merchTotalCents,
  priceMerchCart,
  type MerchItem,
  type MerchLine,
} from '@kgc/shared';
import { db } from './firestore';
import { activeMerch } from './merch';

/** What a refusal hands back to a form: the same shape as `CheckoutState`. */
export interface MerchRefusal {
  error: string;
}

/**
 * The merch a form posted, priced, or the refusal to show. Shared with the
 * merch-only checkout on `/tickets/merch`.
 */
export async function merchFromForm(form: FormData, currency: string): Promise<MerchLine[] | MerchRefusal> {
  const posted = form.getAll('merchLine').map((v) => String(v));
  if (!posted.some((p) => Number(p.split('|')[3]) > 0)) return [];
  const items = await activeMerch();
  const cart = priceMerchCart(posted, items);
  if (!cart.ok) return { error: cart.error };
  if (cart.lines.some((l) => items.find((i) => i.id === l.itemId)?.currency !== currency)) {
    return { error: 'Merch and tickets must be in the same currency.' };
  }
  return cart.lines;
}

/**
 * A merch line as Stripe sees it. Never the ticket's product, so a discount
 * code limited to a ticket cannot come off it.
 *
 * An item with a Stripe product of its own (T582: made when a promo code is
 * created for it) sells as that product, so a code limited to it, the alumni
 * T-shirt, matches this line and no other. Stripe then shows the product's
 * name, without the design and size, so `merchSummary` puts those in the
 * note under the pay button.
 */
export function merchLineItem(line: MerchLine, currency: string, productId?: string, quantity = line.quantity) {
  return {
    quantity,
    price_data: {
      currency,
      unit_amount: line.unitPriceCents,
      ...(productId
        ? { product: productId }
        : {
            product_data: {
              name: `KGC 2027 merch: ${merchLineLabel(line)}`,
              description: MERCH_PICKUP_NOTE,
              // Stripe's "General - Tangible Goods".
              tax_code: 'txcd_99999999',
            },
          }),
    },
  };
}

/**
 * The cart's Stripe lines. Only one unit of an item ever sells as its product,
 * so a free-item code takes one item off and never more (`merchStripeUnits`,
 * T594). Without products (`useProducts` off) every line is inline, as before.
 */
export function merchLineItems(merch: readonly MerchLine[], currency: string, products?: ReadonlyMap<string, string>) {
  return merchStripeUnits(merch, products ?? new Map()).map((u) =>
    merchLineItem(u.line, currency, u.productId, u.quantity),
  );
}

/** Merch item id → its Stripe product, for the items that have one. */
export function merchProductIds(items: readonly MerchItem[]): Map<string, string> {
  return new Map(items.filter((i) => i.stripeProductId).map((i) => [i.id, i.stripeProductId!]));
}

/** Stripe caps `custom_text.submit.message` at 1,200 characters. */
const SUBMIT_MESSAGE_MAX = 1200;

/**
 * "Merch: T-shirt (Et al., L) × 1, KGC socks × 2. Picked up at the conference,
 * no shipping." For the note under Stripe's pay button, where the design and
 * size are otherwise lost on a line that sells as the item's product.
 */
export function merchSummary(merch: readonly MerchLine[], room = SUBMIT_MESSAGE_MAX): string {
  const tail = ` ${MERCH_PICKUP_NOTE}`;
  let list = merch.map((l) => `${merchLineLabel(l)} × ${l.quantity}`).join(', ');
  const max = room - 'Merch: .'.length - tail.length;
  if (list.length > max) list = `${list.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
  return `Merch: ${list}.${tail}`;
}

/**
 * Write the priced cart where the webhook will find it, and return its ref
 * (T387). Before the redirect, like a group's seat list: the cart no longer
 * travels in metadata, because a long item or design name can take one value
 * past Stripe's 500 characters. Throws on failure; callers refuse the checkout
 * then, before any money moves.
 */
export async function recordMerchCart(merch: MerchLine[]): Promise<string> {
  const ref = `mc_${randomBytes(12).toString('hex')}`;
  await db()
    .collection(COLLECTIONS.merchCarts)
    .doc(ref)
    .create({ eventId: EVENT_ID, lines: merch, merchCents: merchTotalCents(merch), createdAt: FieldValue.serverTimestamp() });
  return ref;
}

/**
 * Session metadata for a merch cart: a 27-character ref and the sum, whatever
 * the cart holds. Nothing when there is no merch, so a ticket-only session is
 * exactly as it was.
 */
export function merchMetadata(ref: string | undefined, merch: MerchLine[]): Record<string, string> {
  if (!ref || merch.length === 0) return {};
  return { merchRef: ref, merchCents: String(merchTotalCents(merch)) };
}

/** The buyer's sentence when a cart cannot be saved: nothing has been charged. */
export const MERCH_SAVE_FAILED =
  'We could not save your merch order, so we have not taken you to payment. Nothing was charged. Please try again.';
