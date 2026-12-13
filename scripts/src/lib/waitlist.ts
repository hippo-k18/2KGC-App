import type { Firestore } from "firebase-admin/firestore";
import {
  COLLECTIONS,
  EVENT_ID,
  TIME_ZONE,
  publicSiteOrigin,
  type TicketTypeDoc,
  type WaitlistEntryDoc,
} from "@kgc/shared";
import { sendWaitlistJoined, sendWaitlistOffer, type SendOutcome } from "./email.js";
import {
  expiresLabel,
  heldSeats,
  offerExpiry,
  seatsToOffer,
  waitlistId,
  waitlistState,
  type TierSeats,
  type WaitlistRow,
} from "./waitlist-core.js";
import { mintWaitlistToken } from "./waitlist-token.js";

/**
 * The waitlist's reads and writes (T567), shared by the website (join, claim,
 * the seat holds on the catalogue, marking a purchase) and the dashboard
 * (offer, remove). The rules are in `waitlist-core.ts`.
 *
 * ⚠️ No Firestore sentinels here (AGENTS.md gotcha 8): native Dates only.
 */

const col = (store: Firestore) => store.collection(COLLECTIONS.waitlist);

const ms = (t: unknown): number | undefined => {
  if (!t) return undefined;
  if (t instanceof Date) return t.getTime();
  const maybe = t as { toMillis?: () => number };
  return typeof maybe.toMillis === "function" ? maybe.toMillis() : undefined;
};

export interface WaitlistEntry extends Omit<WaitlistEntryDoc, "offeredAt" | "offerExpiresAt" | "purchasedAt" | "createdAt" | "updatedAt"> {
  id: string;
  offeredAtMs?: number;
  offerExpiresAtMs?: number;
  purchasedAtMs?: number;
  createdAtMs?: number;
}

function toEntry(id: string, d: WaitlistEntryDoc): WaitlistEntry {
  const { offeredAt, offerExpiresAt, purchasedAt, createdAt, updatedAt: _u, ...rest } = d;
  return {
    ...rest,
    id,
    offeredAtMs: ms(offeredAt),
    offerExpiresAtMs: ms(offerExpiresAt),
    purchasedAtMs: ms(purchasedAt),
    createdAtMs: ms(createdAt),
  };
}

/** Every row for this event, oldest first: the order people joined is the queue. */
export async function listWaitlist(store: Firestore): Promise<WaitlistEntry[]> {
  const snap = await col(store).where("eventId", "==", EVENT_ID).get();
  return snap.docs
    .map((d) => toEntry(d.id, d.data() as WaitlistEntryDoc))
    .sort((a, b) => (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0));
}

export async function getWaitlistEntry(store: Firestore, id: string): Promise<WaitlistEntry | null> {
  if (!/^wl_[a-f0-9]{24}$/.test(id)) return null;
  const snap = await col(store).doc(id).get();
  const d = snap.data() as WaitlistEntryDoc | undefined;
  return d && d.eventId === EVENT_ID ? toEntry(snap.id, d) : null;
}

/**
 * Seats held by live offers, per tier, leaving out `exceptId`. One equality
 * filter, on `status`, so no composite index is needed.
 */
export async function waitlistHolds(store: Firestore, now: number, exceptId?: string): Promise<Map<string, number>> {
  const snap = await col(store).where("status", "==", "offered").get();
  const rows: WaitlistRow[] = snap.docs
    .map((d) => ({ id: d.id, data: d.data() as WaitlistEntryDoc }))
    .filter((r) => r.data.eventId === EVENT_ID)
    .map((r) => ({
      id: r.id,
      ticketTypeId: r.data.ticketTypeId,
      status: r.data.status,
      offerExpiresAtMs: ms(r.data.offerExpiresAt),
    }));
  return heldSeats(rows, now, exceptId);
}

export type JoinResult = { ok: true; already: boolean; mail: SendOutcome | "not-sent" } | { ok: false; reason: "bought" };

/** Join, or re-join, the list for one tier. A second join changes nothing and sends nothing. */
export async function joinWaitlist(
  store: Firestore,
  input: { tierId: string; tierName: string; email: string; name: string },
): Promise<JoinResult> {
  const email = input.email.trim().toLowerCase();
  const id = waitlistId(email, input.tierId);
  const ref = col(store).doc(id);
  const now = new Date();
  const outcome = await store.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const prev = snap.data() as WaitlistEntryDoc | undefined;
    if (prev?.status === "purchased") return "bought" as const;
    if (prev && prev.status !== "removed") return "already" as const;
    const row: Record<string, unknown> = {
      eventId: EVENT_ID,
      ticketTypeId: input.tierId,
      tierName: input.tierName,
      email,
      name: input.name,
      status: "waiting",
      createdAt: now,
      updatedAt: now,
    };
    tx.set(ref, row);
    return "joined" as const;
  });
  if (outcome === "bought") return { ok: false, reason: "bought" };
  if (outcome === "already") return { ok: true, already: true, mail: "not-sent" };
  const mail = await sendWaitlistJoined(store, { to: email, name: input.name, tierName: input.tierName });
  return { ok: true, already: false, mail };
}

export type OfferResult =
  | { ok: true; entry: WaitlistEntry; expiresAtMs: number; mail: SendOutcome }
  | { ok: false; reason: "not-found" | "bought" | "removed" | "live-offer" | "no-seat" | "no-tier" };

/**
 * Offer a seat to one row: hold it for `hours` and email the link. Refused
 * when no seat is free under the tier's cap after sales and other live holds;
 * a tier with no cap never sells out, so it never needs a waitlist offer.
 * Re-offering an expired offer is allowed and starts a new hold.
 */
export async function offerWaitlistSeat(
  store: Firestore,
  input: { id: string; hours: number; actor: string; origin?: string },
): Promise<OfferResult> {
  const ref = col(store).doc(input.id);
  const now = Date.now();
  const expires = offerExpiry(now, input.hours);

  const result = await store.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const d = snap.data() as WaitlistEntryDoc | undefined;
    if (!d || d.eventId !== EVENT_ID) return { reason: "not-found" as const };
    const state = waitlistState({ status: d.status, offerExpiresAtMs: ms(d.offerExpiresAt) }, now);
    if (state === "purchased") return { reason: "bought" as const };
    if (state === "removed") return { reason: "removed" as const };
    if (state === "offered") return { reason: "live-offer" as const };

    const tiers = await tx.get(store.collection(COLLECTIONS.ticketTypes).where("eventId", "==", EVENT_ID));
    const all = new Map<string, TierSeats>(tiers.docs.map((t) => [t.id, t.data() as TicketTypeDoc]));
    if (!all.has(d.ticketTypeId)) return { reason: "no-tier" as const };
    const offered = await tx.get(col(store).where("status", "==", "offered"));
    const rows: WaitlistRow[] = offered.docs
      .filter((o) => (o.data() as WaitlistEntryDoc).eventId === EVENT_ID)
      .map((o) => {
        const x = o.data() as WaitlistEntryDoc;
        return { id: o.id, ticketTypeId: x.ticketTypeId, status: x.status, offerExpiresAtMs: ms(x.offerExpiresAt) };
      });
    const held = heldSeats(rows, now, input.id).get(d.ticketTypeId) ?? 0;
    const free = seatsToOffer(d.ticketTypeId, all, held);
    if (free !== null && free < 1) return { reason: "no-seat" as const };

    tx.update(ref, {
      status: "offered",
      offeredAt: new Date(now),
      offerExpiresAt: new Date(expires),
      offeredBy: input.actor,
      offers: (d.offers ?? 0) + 1,
      updatedAt: new Date(now),
    });
    return { entry: toEntry(snap.id, { ...d, status: "offered" }) };
  });
  if (!("entry" in result) || !result.entry) return { ok: false, reason: (result as { reason: Exclude<OfferResult, { ok: true }>["reason"] }).reason };

  const origin = input.origin ?? publicSiteOrigin();
  let mail: SendOutcome = "failed";
  try {
    const claimUrl = `${origin}/tickets/checkout?tier=${encodeURIComponent(result.entry.ticketTypeId)}&w=${encodeURIComponent(mintWaitlistToken(input.id))}`;
    mail = await sendWaitlistOffer(store, {
      to: result.entry.email,
      name: result.entry.name,
      tierName: result.entry.tierName,
      claimUrl,
      expiresLabel: expiresLabel(expires, TIME_ZONE),
    });
  } catch (err) {
    // Minting throws without WEB_ORDER_SECRET. The hold stands; the screen says the mail failed.
    console.error("[waitlist] offer email", err);
  }
  return { ok: true, entry: result.entry, expiresAtMs: expires, mail };
}

/** Take a row off the list. A live hold is released with it. */
export async function removeFromWaitlist(store: Firestore, id: string): Promise<boolean> {
  const ref = col(store).doc(id);
  const snap = await ref.get();
  const d = snap.data() as WaitlistEntryDoc | undefined;
  if (!d || d.eventId !== EVENT_ID || d.status === "purchased") return false;
  const row: Record<string, unknown> = { ...d, status: "removed", updatedAt: new Date() };
  delete row.offerExpiresAt;
  await ref.set(row);
  return true;
}

/**
 * The offer behind a claim link, if it can still be used at `now`: offered,
 * unexpired, for this tier when one is given.
 */
export async function usableOffer(
  store: Firestore,
  id: string,
  now: number,
  tierId?: string,
): Promise<WaitlistEntry | null> {
  const entry = await getWaitlistEntry(store, id);
  if (!entry) return null;
  if (waitlistState(entry, now) !== "offered") return null;
  if (tierId && entry.ticketTypeId !== tierId) return null;
  return entry;
}

/**
 * Called by fulfilment when an order made from an offer link is paid. The row
 * stops holding a seat, because the sale now counts it. Safe to run twice.
 */
export async function markWaitlistPurchased(store: Firestore, id: string, orderId: string): Promise<void> {
  const ref = col(store).doc(id);
  const snap = await ref.get();
  const d = snap.data() as WaitlistEntryDoc | undefined;
  if (!d || d.eventId !== EVENT_ID || d.status === "purchased") return;
  const now = new Date();
  const row: Record<string, unknown> = { ...d, status: "purchased", orderId, purchasedAt: now, updatedAt: now };
  delete row.offerExpiresAt;
  await ref.set(row);
}
