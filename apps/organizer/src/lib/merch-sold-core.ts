/**
 * Merch sold, as the Ticket Add-ons pickup list shows it and as its CSV (T452).
 *
 * One function feeds both, so the file always holds exactly the rows on the
 * screen. Totals only: item, design, size and quantity, plus how many paid
 * orders they came from. No buyer names or emails; per-order merch with the
 * buyer is on Attendee Orders and its export.
 *
 * Not `server-only`, so the tests can call it. `merch.ts` reads Firestore.
 */

import { merchPickupList, toCsv, type MerchLine, type PickupRow } from '@kgc/shared';

export interface MerchSold {
  rows: PickupRow[];
  /** Paid (or partly refunded) orders with at least one merch line, demo orders left out. */
  orders: number;
}

type OrderLike = { status: string; channel?: string; merch?: readonly MerchLine[] };

export function merchSold(orders: readonly OrderLike[]): MerchSold {
  const rows = merchPickupList(orders);
  const counted = orders.filter(
    (o) =>
      (o.merch?.length ?? 0) > 0 &&
      (o.status === 'paid' || o.status === 'partially_refunded') &&
      o.channel !== 'demo',
  ).length;
  return { rows, orders: counted };
}

type CsvRow = { item: string; design: string; size: string; quantity: number | string };

/** The CSV: one row per item, design and size, then the paid-order count it is based on. */
export function merchSoldCsv(sold: MerchSold): string {
  const rows: CsvRow[] = [
    ...sold.rows.map((r) => ({ item: r.name, design: r.optionLabel ?? '', size: r.size ?? '', quantity: r.quantity })),
    { item: 'Paid orders counted', design: '', size: '', quantity: sold.orders },
  ];
  return toCsv(rows, [
    { header: 'Item', value: (r) => r.item },
    { header: 'Design', value: (r) => r.design },
    { header: 'Size', value: (r) => r.size },
    { header: 'Quantity', value: (r) => r.quantity },
  ]);
}
