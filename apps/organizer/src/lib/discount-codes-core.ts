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
}): { discount: string; appliesTo: string[]; warning?: string } | null {
  const itemId = merchPromoItem(input.metadata, input.eventId);
  if (!itemId) return null;
  const item = input.items.find((i) => i.id === itemId);
  const name = item?.name ?? 'a deleted merch item';
  const covers = input.amountOffCents ?? 0;
  const fmt = (cents: number) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: (item?.currency ?? 'usd').toUpperCase() }).format(cents / 100);
  return {
    discount: `One free ${item?.name ?? 'item'}`,
    appliesTo: [`${name} (ticket checkout and merch page)`],
    ...(item && covers < item.priceCents
      ? {
          warning: `Covers ${fmt(covers)}, and the ${item.name} now costs ${fmt(item.priceCents)}, so buyers pay the difference. Make a new code to give it free again.`,
        }
      : {}),
  };
}
