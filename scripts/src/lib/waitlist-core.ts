import { createHash } from "node:crypto";

/**
 * The arithmetic of the waitlist for sold-out tickets (T567). No store, no
 * clock of its own, so `waitlist-core.test.ts` pins it.
 *
 * ── How a seat is held ──────────────────────────────────────────────────────
 *
 * An organizer offers a seat to one person on the list. Until the offer
 * expires that seat counts as taken on the website for everyone except the
 * holder of the offer link, so the public cannot buy it out from under them.
 * Expiry is compared with the clock on every read, so a lapsed offer frees the
 * seat by itself: no timer has to run.
 *
 * An offer is only made when a seat is actually free (sold plus held is under
 * the cap). The team raises the cap, or cancels a ticket, to make one.
 */

/** Only the fields these functions read, so a test can build one in a line. */
export interface WaitlistRow {
  id: string;
  ticketTypeId: string;
  status: "waiting" | "offered" | "purchased" | "removed";
  /** Epoch ms. */
  offerExpiresAtMs?: number;
}

export type WaitlistState = "waiting" | "offered" | "expired" | "purchased" | "removed";

/** `wl_` + a hash of the address and the tier: joining twice is one row. */
export function waitlistId(email: string, tierId: string): string {
  const key = `${email.trim().toLowerCase()}|${tierId}`;
  return `wl_${createHash("sha256").update(key).digest("hex").slice(0, 24)}`;
}

/** What a row means at `now`: an offer past its time is `expired`. */
export function waitlistState(row: Pick<WaitlistRow, "status" | "offerExpiresAtMs">, now: number): WaitlistState {
  if (row.status !== "offered") return row.status;
  return (row.offerExpiresAtMs ?? 0) > now ? "offered" : "expired";
}

/** Seats held per tier at `now`, leaving out `exceptId` (the offer being claimed). */
export function heldSeats(rows: readonly WaitlistRow[], now: number, exceptId?: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    if (r.id === exceptId || waitlistState(r, now) !== "offered") continue;
    out.set(r.ticketTypeId, (out.get(r.ticketTypeId) ?? 0) + 1);
  }
  return out;
}

/** The tier fields seat counting needs. */
export interface TierSeats {
  quantitySold?: number;
  quantityTotal?: number;
  bundleOf?: string[];
}

/**
 * Seats a tier has given up: its own sales plus every bundle sold with it
 * inside, the same count the website's catalogue uses.
 */
export function seatsTaken(id: string, all: ReadonlyMap<string, TierSeats>): number {
  let taken = all.get(id)?.quantitySold ?? 0;
  for (const [otherId, other] of all) {
    if (otherId !== id && other.bundleOf?.includes(id)) taken += other.quantitySold ?? 0;
  }
  return taken;
}

/** Seats free to offer: under the cap, after sales and live holds. Null when the tier has no cap. */
export function seatsToOffer(id: string, all: ReadonlyMap<string, TierSeats>, held: number): number | null {
  const total = all.get(id)?.quantityTotal;
  if (typeof total !== "number") return null;
  return Math.max(0, total - seatsTaken(id, all) - held);
}

/** When an offer made at `now` lapses. Hours are clamped to 1..336 (two weeks). */
export function offerExpiry(now: number, hours: number): number {
  const h = Number.isFinite(hours) ? Math.min(336, Math.max(1, Math.round(hours))) : 48;
  return now + h * 60 * 60 * 1000;
}

/** `2027-04-02T21:00:00Z` → `April 2, 2027 at 5:00 PM EDT`, in the event's zone. */
export function expiresLabel(ms: number, timeZone: string): string {
  const d = new Date(ms);
  const day = new Intl.DateTimeFormat("en-US", { timeZone, month: "long", day: "numeric", year: "numeric" }).format(d);
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(d);
  return `${day} at ${time}`;
}
