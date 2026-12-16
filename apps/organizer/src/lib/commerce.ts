import 'server-only';

import {
  COLLECTIONS,
  EVENT_ID,
  TIME_ZONE,
  type EmailLogDoc,
  type OrderDoc,
  type StripeIgnoredDoc,
  type TicketAudience,
  type TicketTypeDoc,
  type WithId,
  priceNow,
  merchLineLabel,
  type MerchLine,
  type PricePhase,
} from '@kgc/shared';
import {
  outstandingSeatsByTier,
  soldByTier,
  type SoldCountOrder,
} from '@kgc/scripts/src/lib/sold-counts';
import { recordError } from './errors';
import { db } from './firestore';
import { salesByCode, type CodeSplit } from './sales-core';
import { toWallClockInZone } from './time';
import { dayOfInstant } from './time-core';
export { purchaseDay } from './time-core';

/**
 * Every read the Tickets tab does.
 *
 * All of it runs on the server with the Admin SDK — there is no Firebase client
 * in this app at all, so there is nothing for a browser chunk to leak.
 *
 * ── Money is never recomputed from a price list ─────────────────────────────
 *
 * Every figure on these screens comes from the `orders` collection, which
 * records what was actually charged. It would be easy to multiply
 * `ticketTypes.priceCents` by a count and call it revenue; that number would be
 * wrong the moment a discount code, a tax line or a partial refund existed, and
 * it would be wrong *plausibly*, which is worse than being obviously broken.
 *
 * ── No composite index ──────────────────────────────────────────────────────
 *
 * Every query here is a single equality filter on `eventId`, sorted in memory.
 * The emulator does not enforce composite indexes, so `where(eventId) +
 * orderBy(purchasedAt)` passes locally and fails in production with
 * `failed-precondition` — a bug that has shipped twice on this project. A
 * conference's orders number in the low thousands and sort in milliseconds.
 */

/** A plain object safe to hand to a client component — no Timestamps. */
export interface OrderRow {
  id: string;
  externalId: string;
  email: string;
  buyerName?: string;
  companyName?: string;
  status: OrderDoc['status'];
  channel: NonNullable<OrderDoc['channel']>;
  ticketNames: string[];
  /**
   * The tier ids behind `ticketNames`, in the same order.
   *
   * Carried because the *name* cannot answer "was this an exhibitor order?" —
   * audience lives on the ticket type and the only path to it is the id. This
   * was dropped from the read model originally, and the cost was three screens
   * (Exhibitor Orders, Sponsor Orders, and the per-audience confirmation logs)
   * that could describe the join they needed but not perform it.
   *
   * Possibly empty on an order written before the field existed, and possibly
   * pointing at a deleted tier. Both are handled by treating an unresolvable id
   * as "unknown audience" rather than as "attendee", because guessing here
   * moves money into the wrong column of a ledger.
   */
  ticketTypeIds: string[];
  seatCount: number;
  subtotalCents: number;
  taxCents: number;
  discountCents: number;
  /** The group rate (5+ in-person tickets, 10%) across the order, or 0. Already out of the total. */
  groupDiscountCents: number;
  totalCents: number;
  refundedCents: number;
  /** What the event actually keeps. Total minus whatever went back. */
  netCents: number;
  currency: string;
  /** ISO 8601, so the client can format without a Timestamp class. */
  purchasedAt: string;
  refundedAt?: string;
  /** Set when a chargeback cancelled the order. */
  disputedAt?: string;
  promotionCode?: string;
  /** The tracked link this purchase came through. See `OrderDoc.campaignCode`. */
  campaignCode?: string;
  poNumber?: string;
  stripePaymentIntentId?: string;
  stripeInvoiceId?: string;
  hostedInvoiceUrl?: string;
  registrationIds: string[];
  markedPaidBy?: string;
  /** True when a refund can be issued from here — a paid Stripe card payment. */
  refundable: boolean;
  /** Merch on the order (T380), and the same as one readable line for lists and the CSV. */
  merch: MerchLine[];
  merchLabel: string;
  /** Merch bought on its own, from the website's merch page: no seats. */
  merchOnly: boolean;
}

function iso(t: { toDate(): Date } | undefined): string | undefined {
  try {
    return t?.toDate().toISOString();
  } catch {
    // A malformed timestamp on one legacy order must not take the page down.
    return undefined;
  }
}

/** The wall clock a person in `zone` reads off a stored instant. */
function localOf(t: { toDate(): Date } | undefined, zone: string): string | undefined {
  try {
    return t ? toWallClockInZone(t.toDate(), zone) : undefined;
  } catch {
    return undefined;
  }
}

function toRow(id: string, o: OrderDoc): OrderRow {
  const refundedCents = o.refundedCents ?? 0;
  const items = o.items ?? [];

  return {
    id,
    externalId: o.externalId,
    // Erasure sets these to null (person-data-core.ts), and every screen that
    // lists orders reads them as strings: one erased order took the whole of
    // Attendee Orders down (T138B, TK-301).
    email: o.email ?? '',
    buyerName: o.buyerName ?? undefined,
    companyName: o.companyName ?? undefined,
    status: o.status,
    // Orders written before the in-house move carry no channel. They all came
    // through Checkout, so that is the honest default rather than 'manual'.
    channel: o.channel ?? 'checkout',
    ticketNames: items.map((i) => i.ticketTypeName).filter(Boolean),
    ticketTypeIds: items.map((i) => i.ticketTypeId).filter(Boolean),
    seatCount: o.kind === 'merch' ? 0 : items.reduce((n, i) => n + (i.quantity || 1), 0) || 1,
    subtotalCents: o.subtotalCents ?? o.totalCents,
    taxCents: o.taxCents ?? 0,
    discountCents: o.discountCents ?? 0,
    groupDiscountCents: o.groupDiscountCents ?? 0,
    totalCents: o.totalCents,
    refundedCents,
    netCents: o.totalCents - refundedCents,
    currency: o.currency,
    purchasedAt: iso(o.purchasedAt) ?? new Date(0).toISOString(),
    refundedAt: iso(o.refundedAt),
    disputedAt: iso(o.disputedAt),
    promotionCode: o.promotionCode,
    campaignCode: o.campaignCode,
    poNumber: o.poNumber,
    stripePaymentIntentId: o.stripePaymentIntentId,
    stripeInvoiceId: o.stripeInvoiceId,
    hostedInvoiceUrl: o.hostedInvoiceUrl,
    registrationIds: o.registrationIds ?? [],
    markedPaidBy: o.markedPaidBy,
    merch: o.merch ?? [],
    merchLabel: (o.merch ?? [])
      .map((l) => `${merchLineLabel(l)} × ${l.quantity}${l.promotionCode ? ` (${l.promotionCode})` : ''}`)
      .join('; '),
    merchOnly: o.kind === 'merch',
    /**
     * Refundable means all four of these at once, and each exclusion is a
     * different way the button would otherwise lie:
     *
     *   `paid`               — a pending or already-refunded order has nothing
     *                          to send back.
     *   a payment intent     — Stripe needs something to refund *against*, and
     *                          legacy or manually-recorded orders have none.
     *   not a demo           — no money was ever taken, so there is none to
     *                          return; the button would fail at Stripe.
     *   not an invoice       — invoice refunds are credit notes, a different
     *                          Stripe API with different accounting. Out of
     *                          scope here rather than silently wrong.
     */
    refundable:
      o.status === 'paid' &&
      Boolean(o.stripePaymentIntentId) &&
      (o.channel ?? 'checkout') !== 'demo' &&
      (o.channel ?? 'checkout') !== 'invoice',
  };
}

/** Every order for this event, newest purchase first. */
/**
 * A checkout that was started and never paid: `cancelled` with no ticket ever
 * issued. A paid order that a chargeback cancelled is also `cancelled`, and
 * was listed on Abandoned Registration as "No money moved" (T135B, TK-303);
 * it has `disputedAt` since T136 and issued tickets either way.
 */
export function isAbandoned(o: Pick<OrderRow, 'status' | 'disputedAt' | 'registrationIds'>): boolean {
  return o.status === 'cancelled' && !o.disputedAt && o.registrationIds.length === 0;
}

export async function listOrders(): Promise<OrderRow[]> {
  const snap = await db().collection(COLLECTIONS.orders).where('eventId', '==', EVENT_ID).get();
  return snap.docs
    .map((d) => toRow(d.id, d.data() as OrderDoc))
    .sort((a, b) => b.purchasedAt.localeCompare(a.purchasedAt));
}

export async function getOrder(id: string): Promise<OrderRow | null> {
  const doc = await db().collection(COLLECTIONS.orders).doc(id).get();
  if (!doc.exists) return null;
  const data = doc.data() as OrderDoc;
  if (data.eventId !== EVENT_ID) return null;
  return toRow(doc.id, data);
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

export interface TierSales {
  ticketTypeId: string;
  name: string;
  sold: number;
  refunded: number;
  grossCents: number;
  netCents: number;
}

export interface SalesSummary {
  currency: string;
  /** Everything charged, before refunds. */
  grossCents: number;
  refundedCents: number;
  /** What the event keeps. This is the number that matters. */
  netCents: number;
  taxCents: number;
  discountCents: number;
  /** Orders that resulted in at least one live registration. */
  paidOrders: number;
  refundedOrders: number;
  /** Raised, sent, and not yet paid. Money the event is owed. */
  outstandingInvoices: number;
  outstandingCents: number;
  ticketsSold: number;
  byTier: TierSales[];
  /**
   * What each discount code was worth, over the same settled orders as
   * `byTier`. Empty until a buyer uses one, which cannot happen before there is
   * a payment account to create codes on.
   */
  byCode: CodeSplit;
  /** ISO date → net cents, ascending. Drives the sales-over-time strip. */
  daily: { date: string; netCents: number; orders: number }[];
  /** Test purchases, counted separately so they never pollute revenue. */
  demoOrders: number;
}

/**
 * The Summary screen's numbers, computed in one pass over the orders.
 *
 * Demo orders are excluded from every money figure and counted on their own.
 * A test purchase writes a real order document by design — that is what makes
 * the demo faithful — and letting it into revenue would make the first live
 * figure the organizer sees be wrong by however many times somebody clicked
 * the test button.
 */
export async function salesSummary(): Promise<SalesSummary> {
  const orders = await listOrders();

  // Ticket orders only. Demo orders took no money, and a record with no ticket
  // line is not a sale: an order stub written for a refund before T136 had
  // only a refunded amount, which would count as negative revenue (T142).
  const real = orders.filter(
    (o) => o.channel !== 'demo' && (o.ticketNames.length > 0 || o.ticketTypeIds.length > 0),
  );
  const demoOrders = orders.length - real.length;

  const counted = real.filter((o) => o.status === 'paid' || o.status === 'partially_refunded');
  const refundedOrders = real.filter(
    (o) => o.status === 'refunded' || o.status === 'partially_refunded',
  ).length;

  const outstanding = real.filter((o) => o.status === 'pending' && o.channel === 'invoice');

  const sum = (rows: OrderRow[], pick: (o: OrderRow) => number) =>
    rows.reduce((n, o) => n + pick(o), 0);

  // Gross counts fully-refunded orders too: money did change hands, and hiding
  // it makes gross and net differ by an amount nothing on the page explains.
  const settled = real.filter((o) => o.status !== 'pending' && o.status !== 'cancelled');

  const byTierMap = new Map<string, TierSales>();
  for (const o of settled) {
    for (const name of o.ticketNames.length > 0 ? o.ticketNames : ['(unknown)']) {
      const key = name;
      const entry = byTierMap.get(key) ?? {
        ticketTypeId: key,
        name,
        sold: 0,
        refunded: 0,
        grossCents: 0,
        netCents: 0,
      };
      const share = Math.round(o.totalCents / Math.max(1, o.ticketNames.length || 1));
      const netShare = Math.round(o.netCents / Math.max(1, o.ticketNames.length || 1));
      entry.sold += o.status === 'refunded' ? 0 : 1;
      entry.refunded += o.status === 'refunded' ? 1 : 0;
      entry.grossCents += share;
      entry.netCents += netShare;
      byTierMap.set(key, entry);
    }
  }

  const dailyMap = new Map<string, { netCents: number; orders: number }>();
  for (const o of settled) {
    // The New York date, not the UTC one: a 23:30 sale belongs to that day.
    const date = dayOfInstant(o.purchasedAt);
    const entry = dailyMap.get(date) ?? { netCents: 0, orders: 0 };
    entry.netCents += o.netCents;
    entry.orders += 1;
    dailyMap.set(date, entry);
  }

  return {
    // One currency across the event. Taken from the data rather than assumed,
    // so a future EUR tier shows its own symbol instead of a wrong one.
    currency: settled[0]?.currency ?? 'usd',
    grossCents: sum(settled, (o) => o.totalCents),
    refundedCents: sum(settled, (o) => o.refundedCents),
    netCents: sum(settled, (o) => o.netCents),
    taxCents: sum(settled, (o) => o.taxCents),
    discountCents: sum(settled, (o) => o.discountCents),
    paidOrders: counted.length,
    refundedOrders,
    outstandingInvoices: outstanding.length,
    outstandingCents: sum(outstanding, (o) => o.totalCents),
    ticketsSold: sum(counted, (o) => o.seatCount),
    byTier: [...byTierMap.values()].sort((a, b) => b.netCents - a.netCents),
    // The same `settled` rows the tier split and the daily strip read, so the
    // three panels on Summary cannot disagree about which orders exist.
    byCode: salesByCode(settled),
    daily: [...dailyMap.entries()]
      .map(([date, v]) => ({ date, ...v }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    demoOrders,
  };
}

// ---------------------------------------------------------------------------
// Ticket types
// ---------------------------------------------------------------------------

export interface TicketTypeRow {
  id: string;
  name: string;
  /**
   * Set on an add-on sold only inside a bundle, never by itself. On an extra
   * (`kind: 'extra'`, Workshops) it is the ticket the buyer must hold instead.
   */
  addOnFor?: string;
  /** `extra`: sold on its own and added to the holder's existing badge. */
  kind?: 'admission' | 'extra';
  /**
   * What the website charges today: the current price phase's price, or for a
   * bundle the sum of its parts. Every list in the dashboard prints this, so
   * none of them shows a price the website stopped charging on 1 December.
   */
  priceCents: number;
  /** The stored flat price, which the editor's Price box edits. */
  flatPriceCents: number;
  /** The price ladder, when the tier has one. */
  pricePhases?: PricePhase[];
  /** The current phase's name, "Early Bird". */
  phase?: string;
  /**
   * Set when the price phases stop the website selling this tier right now:
   * the current phase is marked off sale or has no price, or no phase has
   * started. A bundle carries it when any of its parts does. The lists print it
   * in place of the sales window, so an off-sale add-on does not read as on sale.
   */
  offSale?: string;
  /** "Best value", over the ticket on the tickets page. */
  badge?: string;
  /** Set on a bundle: the tiers whose prices it adds up. */
  bundleOf?: string[];
  currency: string;
  tagline: string;
  visible: boolean;
  sortOrder: number;
  inPerson: boolean;
  featured: boolean;
  quantityTotal?: number;
  quantitySold: number;
  /**
   * Typed as the union, not as `string`. It decides which public page sells the
   * tier and which ledger an order lands in, so a widened type here means every
   * caller has to re-narrow it — and one of them will forget.
   */
  audience: TicketAudience;
  includes: string[];
  /**
   * The grouped form of `includes`, and **the one the public tickets page
   * actually renders** for any tier that has it (`apps/web/src/app/tickets/
   * page.tsx:31` prefers `groups` and falls back to `includes`).
   *
   * It was missing from this row for a long time, and the cost was the single
   * most misleading control in the dashboard: `all-access` and `main-conference`
   * — the two headline tiers — both carry `groups` from the seed, so editing
   * "What's included" for either of them changed the order rail and the smaller
   * cards and **nothing at all on the panels a buyer reads**. Carrying it here
   * is what lets the editor own it.
   *
   * A group with no `items` is a heading on its own, which is how the seed
   * expresses "KGC Video Library Subscription (3 months)".
   */
  groups: { heading: string; items: string[] }[];
  /**
   * Entitlements, not display copy. `attendees/ticket-session-mapping` derives
   * workshop access from `includesWorkshops` — deriving it by pattern-matching
   * the `includes` bullet list instead would grant access to any tier whose
   * prose happened to mention the word.
   */
  includesWorkshops: boolean;
  includesVideoLibrary: boolean;
  /** UTC ISO instants — for comparisons, never for display. */
  salesOpenAt?: string;
  salesCloseAt?: string;
  /**
   * The same two moments as wall clock in `salesTimeZone` — for display and for
   * the `datetime-local` boxes, never for comparison.
   *
   * Both halves are carried because both are needed and neither substitutes for
   * the other. Slicing the UTC ISO string to show a date, which every ticket
   * screen used to do, prints the wrong day for any window closing after 20:00
   * Eastern — and a "sales close 30 April" that is really 1 May is the kind of
   * wrong that only surfaces in an argument with a buyer.
   */
  salesOpenAtLocal?: string;
  salesCloseAtLocal?: string;
  salesTimeZone: string;
}

function toTicketRow(id: string, t: TicketTypeDoc): TicketTypeRow {
  const zone = t.salesTimeZone ?? TIME_ZONE;
  const now = priceNow(t, new Date(), zone);
  return {
    id,
    name: t.name,
    addOnFor: t.addOnFor,
    ...(t.kind ? { kind: t.kind } : {}),
    priceCents: now.priceCents,
    flatPriceCents: t.priceCents,
    pricePhases: t.pricePhases,
    phase: now.phase,
    offSale: now.onSale ? undefined : now.unavailableReason,
    badge: t.badge,
    bundleOf: t.bundleOf,
    currency: t.currency,
    tagline: t.tagline ?? '',
    visible: t.visible !== false,
    sortOrder: t.sortOrder ?? 0,
    inPerson: t.inPerson ?? true,
    featured: t.featured ?? false,
    quantityTotal: t.quantityTotal,
    quantitySold: t.quantitySold ?? 0,
    audience: t.audience ?? 'attendee',
    includes: t.includes ?? [],
    groups: (t.groups ?? []).map((g) => ({ heading: g.heading, items: g.items ?? [] })),
    includesWorkshops: t.includesWorkshops === true,
    includesVideoLibrary: t.includesVideoLibrary === true,
    salesOpenAt: iso(t.salesOpenAt),
    salesCloseAt: iso(t.salesCloseAt),
    /**
     * Stored wall clock when there is one, computed from the instant when there
     * is not. The fallback is what makes this safe to deploy over tiers written
     * before the window carried a zone: they get the right local string on the
     * next read, and the right stored one on the next save.
     */
    salesOpenAtLocal: t.salesOpenAtLocal ?? localOf(t.salesOpenAt, zone),
    salesCloseAtLocal: t.salesCloseAtLocal ?? localOf(t.salesCloseAt, zone),
    salesTimeZone: zone,
  };
}

export async function listTicketTypes(): Promise<TicketTypeRow[]> {
  const snap = await db()
    .collection(COLLECTIONS.ticketTypes)
    .where('eventId', '==', EVENT_ID)
    .get();
  const rows = snap.docs.map((d) => toTicketRow(d.id, d.data() as TicketTypeDoc));
  // A bundle costs what its parts cost today, as the website works it out.
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const row of rows) {
    const parts = (row.bundleOf ?? []).map((id) => byId.get(id));
    if (parts.length && parts.every(Boolean)) {
      row.priceCents = parts.reduce((sum, p) => sum + p!.priceCents, 0);
      row.offSale ??= parts.find((p) => p!.offSale)?.offSale;
    }
  }
  return rows.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
}

/**
 * What the `orders` ledger says about seats, per tier.
 *
 * `quantitySold` on the tier document is the number the sold-out check reads,
 * and it is a one-way ratchet — incremented at fulfilment, never decremented on
 * refund, and best-effort in both writers. So it is the one figure on these
 * screens with nothing to check it against. This is that check: the same fold
 * `scripts/ops/reconcile-sold-counts.ts` applies, over the same collection, so
 * the dashboard's readout and the ops job can never give different answers
 * about whether a tier is sold out.
 *
 * `outstanding` is the other half — seats on invoices raised and not paid.
 * Capacity is checked when an invoice is *raised* and not again when it is
 * paid, which on net-30 terms is a thirty-day window in which a capped tier can
 * be sold out from under an invoice. Nothing can close that window from this
 * app (it is the webhook's job), but "12 sold, 6 more invoiced, cap 16" at
 * least makes the oversell a decision somebody takes on purpose.
 *
 * Reads the raw documents rather than `listOrders()` because the fold needs
 * per-line `quantity`, and the read model flattens an invoice's several lines
 * into one seat count.
 */
export async function soldCountLedger(): Promise<{
  sold: Map<string, number>;
  outstanding: Map<string, number>;
}> {
  const snap = await db().collection(COLLECTIONS.orders).where('eventId', '==', EVENT_ID).get();
  const docs = snap.docs.map((d) => d.data() as SoldCountOrder);
  return { sold: soldByTier(docs), outstanding: outstandingSeatsByTier(docs) };
}

export async function getTicketType(id: string): Promise<WithId<TicketTypeDoc> | null> {
  const doc = await db().collection(COLLECTIONS.ticketTypes).doc(id).get();
  if (!doc.exists) return null;
  const data = doc.data() as TicketTypeDoc;
  if (data.eventId !== EVENT_ID) return null;
  return { id: doc.id, ...data };
}

// ---------------------------------------------------------------------------
// Email log
// ---------------------------------------------------------------------------

export interface EmailRow {
  id: string;
  to: string;
  template: EmailLogDoc['template'];
  subject: string;
  status: EmailLogDoc['status'];
  error?: string;
  reason?: string;
  /**
   * The order a receipt belongs to, when it is a receipt.
   *
   * Absent on `bulk-message` rows, which is the distinction that matters: it is
   * the only way to tell an organizer's newsletter from a transactional receipt
   * without matching on the template name, and it is what lets a per-audience
   * confirmation log join through the order to the ticket type.
   */
  orderId?: string;
  at: string;
}

/**
 * Recent transactional email, newest first.
 *
 * Exists so "I never got my confirmation" has an answer other than a shrug.
 * Capped rather than paged: this is a diagnostic strip on the transaction
 * screen, not a mailbox.
 */
export async function recentEmails(limit = 100): Promise<EmailRow[]> {
  const snap = await db().collection(COLLECTIONS.emailLog).where('eventId', '==', EVENT_ID).get();
  return snap.docs
    .map((d) => {
      const e = d.data() as EmailLogDoc;
      return {
        id: d.id,
        // Null once the recipient has been erased.
        to: e.to ?? '',
        template: e.template,
        subject: e.subject,
        status: e.status,
        error: e.error,
        reason: e.reason,
        orderId: e.orderId,
        at: iso(e.at) ?? new Date(0).toISOString(),
      };
    })
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, limit);
}

export interface IgnoredStripeRow {
  id: string;
  kind: StripeIgnoredDoc['kind'];
  eventType: string;
  stripeId: string;
  amountCents: number;
  currency: string;
  email?: string;
  name?: string;
  description?: string;
  at: string;
}

/**
 * Stripe activity the ticketing webhook saw and ignored, newest first.
 *
 * The KGC Stripe account also takes sponsorships, Payment Links and invoices
 * raised by hand, and all of it reaches the ticketing webhook. None of it is
 * an error, so it is not in the audit log; it is listed here, quietly, in case
 * somebody paid for a ticket the wrong way (T142).
 */
export async function recentIgnoredStripe(limit = 50): Promise<IgnoredStripeRow[]> {
  try {
    const snap = await db().collection(COLLECTIONS.stripeIgnored).where('eventId', '==', EVENT_ID).get();
    return snap.docs
      .map((d) => {
        const e = d.data() as StripeIgnoredDoc;
        return {
          id: d.id,
          kind: e.kind,
          eventType: e.eventType,
          stripeId: e.stripeId,
          amountCents: e.amountCents ?? 0,
          currency: e.currency ?? 'usd',
          email: e.email ?? undefined,
          name: e.name ?? undefined,
          description: e.description ?? undefined,
          at: iso(e.at) ?? new Date(0).toISOString(),
        };
      })
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, limit);
  } catch (err) {
    recordError('commerce.recentIgnoredStripe', err);
    return [];
  }
}

/** `119900` → `$1,199.00`. Cents shown here, unlike the public site: this is a ledger. */
export function money(cents: number, currency = 'usd'): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: currency.toUpperCase(),
  }).format(cents / 100);
}
