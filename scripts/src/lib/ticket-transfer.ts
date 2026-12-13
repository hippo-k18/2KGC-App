import type { Auth } from "firebase-admin/auth";
import type { Firestore } from "firebase-admin/firestore";
import {
  COLLECTIONS,
  DOOR_CHECK_IN_LIST_ID,
  EVENT_ID,
  SUBCOLLECTIONS,
  publicSiteOrigin,
  ticketLabel,
  type OrderDoc,
  type RegistrationDoc,
  type TicketTransferDoc,
} from "@kgc/shared";
import { sendPurchaseConfirmation, sendTicketTransferred, type SendOutcome } from "./email.js";
import { ensureRegistration } from "./fulfilment.js";
import { claimCode, qrSecret, registrationId } from "./ids.js";
import { mintOrderToken } from "./order-token.js";
import { cleanTransferee, type TransferRefusal } from "./ticket-transfer-core.js";

/**
 * Handing a ticket from one person to another (T567). One implementation for
 * both callers: the holder on the website's `/order/{token}`, and an organizer
 * on Attendees › Manage Attendees. Neither can import the other, so it lives
 * here beside `ensureRegistration`, which it calls.
 *
 * A registration's id is `reg_` + sha256(email), so a transfer is a move: the
 * new holder's document is created (or revived) where sign-in and the desk
 * expect it, and the old one is kept as `transferred` with a forward link.
 *
 * What it guarantees:
 *  - **Both badges are reissued.** The new holder gets a fresh `qrSecret` and
 *    claim code even when their address already had an old, inactive document,
 *    and the old document's secret is rotated too, so neither a printed badge
 *    nor a screenshot of the old holder's QR scans afterwards.
 *  - **Stripe is not touched.** The money stays on the original order; the
 *    order gains the new registration id so it still names who holds the seat.
 *  - **Both people are emailed**: the new holder gets the ticket confirmation
 *    with their own link, the old holder a notice that it has gone.
 *  - **History**: one `ticketTransfers` row per transfer.
 *
 * ⚠️ No Firestore sentinels in this file (AGENTS.md gotcha 8): fields are
 * removed by writing the whole document back without them, inside the
 * transaction, and times are native Dates.
 */

export interface TransferInput {
  fromId: string;
  to: { name: string; email: string; title?: string; company?: string };
  via: TicketTransferDoc["via"];
  /** The organizer's address. A holder's own transfer records their address instead. */
  actor: string;
  /** Organizer transfers only: the policy was bypassed. Recorded, not enforced here. */
  override?: boolean;
  /** Refuse a ticket already used at the door. The holder's own transfer sets it. */
  refuseCheckedIn?: boolean;
}

export type TransferResult =
  | {
      ok: true;
      toId: string;
      from: RegistrationDoc;
      ticketType: string;
      mail: { newHolder: SendOutcome; oldHolder: SendOutcome };
    }
  | { ok: false; reason: TransferRefusal | "not-found" | "target-active" };

const regs = (store: Firestore) => store.collection(COLLECTIONS.registrations);

/** Whether the registration has a door check-in. */
export async function checkedInAtDoor(store: Firestore, rid: string): Promise<boolean> {
  const snap = await store
    .collection(COLLECTIONS.checkInLists)
    .doc(DOOR_CHECK_IN_LIST_ID)
    .collection(SUBCOLLECTIONS.checkIns)
    .doc(rid)
    .get();
  return snap.exists;
}

export async function transferTicket(store: Firestore, auth: Auth | null, input: TransferInput): Promise<TransferResult> {
  const fromSnap = await regs(store).doc(input.fromId).get();
  const from = fromSnap.data() as RegistrationDoc | undefined;
  if (!from || from.eventId !== EVENT_ID) return { ok: false, reason: "not-found" };
  if (from.status !== "active") return { ok: false, reason: "inactive" };

  const cleaned = cleanTransferee(input.to, from.email);
  if (!cleaned.ok) return { ok: false, reason: cleaned.reason };
  const toId = registrationId(cleaned.email);
  if (toId === input.fromId) return { ok: false, reason: "same-address" };

  const target = (await regs(store).doc(toId).get()).data() as RegistrationDoc | undefined;
  if (target?.status === "active") return { ok: false, reason: "target-active" };
  if (input.refuseCheckedIn && (await checkedInAtDoor(store, input.fromId))) return { ok: false, reason: "checked-in" };

  const ticketType = from.ticketType ?? "Added by organizer";
  await ensureRegistration(store, { email: cleaned.email, name: cleaned.name, ticketType });

  const newClaim = claimCode();
  const now = new Date();
  const moved = await store.runTransaction(async (tx) => {
    const a = await tx.get(regs(store).doc(input.fromId));
    const b = await tx.get(regs(store).doc(toId));
    const fresh = a.data() as RegistrationDoc | undefined;
    const dest = b.data() as RegistrationDoc | undefined;
    // Somebody else moved it first (a double press, or the team at the same moment).
    if (!fresh || fresh.status !== "active" || !dest) return false;

    const next: Record<string, unknown> = {
      ...dest,
      name: cleaned.name,
      status: "active",
      qrSecret: qrSecret(),
      claimCode: newClaim,
      transferredFrom: input.fromId,
      updatedAt: now,
    };
    delete next.transferredTo;
    delete next.seatRelease;
    delete next.tempPassword;
    const title = input.to.title?.trim();
    const company = input.to.company?.trim();
    if (title) next.title = title;
    else delete next.title;
    if (company) next.company = company;
    else delete next.company;
    // Workshops on the badge goes with the ticket.
    if (fresh.extras?.length) {
      next.extras = fresh.extras;
      next.extraNames = fresh.extraNames ?? fresh.extras.map((e) => e.name);
    }
    tx.set(b.ref, next);

    const old: Record<string, unknown> = {
      ...fresh,
      status: "transferred",
      transferredTo: toId,
      // The old badge must not answer to anything any more.
      qrSecret: qrSecret(),
      claimCode: claimCode(),
      updatedAt: now,
    };
    delete old.tempPassword;
    delete old.extras;
    delete old.extraNames;
    tx.set(a.ref, old);

    const history: TicketTransferDoc = {
      eventId: EVENT_ID,
      fromRegistrationId: input.fromId,
      toRegistrationId: toId,
      fromEmail: fresh.email,
      ...(fresh.name ? { fromName: fresh.name } : {}),
      toEmail: cleaned.email,
      toName: cleaned.name,
      ticketType,
      via: input.via,
      // The holder's own transfer is signed by their address.
      actor: input.via === "attendee" ? fresh.email : input.actor,
      ...(input.override ? { override: true } : {}),
      createdAt: now as unknown as TicketTransferDoc["createdAt"],
    };
    tx.set(store.collection(COLLECTIONS.ticketTransfers).doc(), history);
    return true;
  });
  if (!moved) return { ok: false, reason: "inactive" };

  // Orders that named the old registration also name the new one, so the
  // seat's holder can be found from the order. Plain arrays, no sentinels.
  const orders = await store.collection(COLLECTIONS.orders).where("registrationIds", "array-contains", input.fromId).get();
  for (const o of orders.docs) {
    const data = o.data() as OrderDoc;
    if (data.eventId !== EVENT_ID) continue;
    const ids = data.registrationIds ?? [];
    const extra = data.extraRegistrationIds ?? [];
    await o.ref.update({
      registrationIds: ids.includes(toId) ? ids : [...ids, toId],
      ...(extra.includes(input.fromId) && !extra.includes(toId) ? { extraRegistrationIds: [...extra, toId] } : {}),
      updatedAt: now,
    });
  }

  if (auth) {
    await setAppAccess(store, auth, from.email, false);
    await setAppAccess(store, auth, cleaned.email, true);
  }

  const label = ticketLabel({ ticketType, extraNames: from.extraNames });
  let newHolder: SendOutcome = "failed";
  try {
    newHolder = await sendPurchaseConfirmation(store, {
      to: cleaned.email,
      name: cleaned.name,
      ticketType: label,
      amountCents: 0,
      currency: "usd",
      orderUrl: `${publicSiteOrigin()}/order/${mintOrderToken({ rid: toId })}`,
      claimCode: newClaim,
      registrationId: toId,
    });
  } catch (err) {
    // Minting the link throws without its secret. The ticket is already moved.
    console.error("[ticket-transfer] confirmation for the new holder", err);
  }
  const oldHolder = await sendTicketTransferred(store, {
    to: from.email,
    name: from.name,
    toName: cleaned.name,
    ticketType: label,
    registrationId: input.fromId,
  });

  return { ok: true, toId, from, ticketType, mail: { newHolder, oldHolder } };
}

/**
 * Whether an active registration still answers to this address, as its own
 * address or as an alternate.
 */
export async function holdsActiveTicket(store: Firestore, email: string): Promise<boolean> {
  const address = email.trim().toLowerCase();
  const [own, alt] = await Promise.all([
    regs(store).where("email", "==", address).where("status", "==", "active").limit(5).get(),
    regs(store).where("altEmails", "array-contains", address).limit(10).get(),
  ]);
  const live = (d: { data(): unknown }) => {
    const r = d.data() as RegistrationDoc;
    return r.eventId === EVENT_ID && r.status === "active";
  };
  return own.docs.some(live) || alt.docs.some(live);
}

/**
 * End, or restore, the app access a ticket gave: the `registered` claim, with
 * refresh tokens revoked on the way out. Anybody whose roles go beyond
 * attendee keeps it, and so does an address with another active ticket.
 * Best effort: never throws.
 */
export async function setAppAccess(
  store: Firestore,
  auth: Auth,
  email: string,
  allowed: boolean,
): Promise<"changed" | "kept" | "none"> {
  try {
    const user = await auth.getUserByEmail(email).catch(() => null);
    if (!user) return "none";
    const claims = (user.customClaims ?? {}) as { registered?: boolean; roles?: string[] };
    if (allowed) {
      if (claims.registered) return "kept";
      await auth.setCustomUserClaims(user.uid, {
        ...claims,
        registered: true,
        roles: claims.roles?.length ? claims.roles : ["attendee"],
        eventId: EVENT_ID,
      });
      return "changed";
    }
    const attendeeOnly = (claims.roles ?? []).every((r) => r === "attendee");
    if (!claims.registered || !attendeeOnly) return "kept";
    if (await holdsActiveTicket(store, email)) return "kept";
    await auth.setCustomUserClaims(user.uid, { ...claims, registered: false });
    await auth.revokeRefreshTokens(user.uid);
    return "changed";
  } catch (err) {
    console.error("[ticket-transfer] app access", err);
    return "none";
  }
}
