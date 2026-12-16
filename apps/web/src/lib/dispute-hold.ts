/**
 * What a chargeback took away, written down so a won dispute can put it back
 * exactly (T599 #4).
 *
 * `charge.dispute.created` withdraws the tickets: the order goes `cancelled`
 * with `disputedAt`, the badges are cancelled (or, for a badge that also holds
 * Workshops from another payment, rewritten as a Workshops-only badge), seats
 * go back on sale and app access ends. Before this module a won dispute only
 * raised a note asking a person to undo all of that by hand.
 *
 * ── How it stays precise ────────────────────────────────────────────────────
 *
 * The webhook reads every document the dispute path may touch before it runs
 * and again after, and keeps only what changed: `disputeHolds/{disputeId}`
 * holds the before and after of each of those fields. A won dispute restores
 * the before, and only if every document still reads exactly as the dispute
 * left it. Anything that moved since (a refund, an organizer's cancel or
 * reinstate, a transfer) means the dispute is no longer the only reason for
 * the state, so nothing is restored and a person is asked to look. All or
 * nothing, in one transaction.
 *
 * ── Idempotence ─────────────────────────────────────────────────────────────
 *
 * The hold's `state` is the guard. `open` is the only state a restore starts
 * from, and the transaction that restores also moves it to `restored`, so a
 * replayed `closed` finds nothing to do. A replayed `created` after the dispute
 * closed sees a state other than `open` and withdraws nothing. A `closed`
 * that arrives before its `created` writes the hold itself, so the late
 * `created` skips too.
 *
 * Plain module: takes the Firestore it works on, imports no `server-only`, so
 * `tests/webhook` can run it against the emulator.
 */

import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID, SUBCOLLECTIONS, type OrderDoc, type RegistrationDoc } from '@kgc/shared';
import { normaliseEmail, registrationId } from '@kgc/scripts/src/lib/ids';
import { currentHolder } from '@kgc/scripts/src/lib/fulfilment';

/** Server-only; no client rule matches it, so `firestore.rules` denies it. */
export const DISPUTE_HOLDS = COLLECTIONS.disputeHolds;

/** What the dispute path writes on a badge (cancel, `releaseAdmission`, `removeOrderExtras`). */
const REG_FIELDS = ['status', 'ticketType', 'extras', 'extraNames', 'releasedAdmissions', 'orderId', 'seat'];
/** What `cancelRegistrationByOrder` writes on the disputed order. */
const ORDER_FIELDS = ['status', 'disputedAt'];
/** What `releaseAdmission` writes on the order that takes a badge over. */
const OTHER_ORDER_FIELDS = ['extraRegistrationIds'];

type Fields = Record<string, unknown>;

export interface DocChange {
  id: string;
  before: Fields;
  after: Fields;
}

export interface EntitlementChange {
  uid: string;
  kind: string;
  /** The grant before the dispute. Restored by adding the order back to it. */
  before: Fields;
}

export type HoldState = 'open' | 'restored' | 'blocked' | 'won_unrecorded' | 'closed_before_open';

export interface DisputeHoldDoc {
  eventId: string;
  disputeId: string;
  orderId: string;
  state: HoldState;
  order?: { before: Fields; after: Fields };
  registrations?: DocChange[];
  otherOrders?: DocChange[];
  entitlements?: EntitlementChange[];
  /** The seats `dispute.created` gave back to `quantitySold`. */
  seatsReturned?: { ticketTypeId: string; quantity: number }[];
  /** Addresses whose app access the dispute ended. */
  appAccessEnded?: string[];
  /** Badges the dispute cancelled that were outside the snapshot (legacy orders). */
  unrecorded?: string[];
  openedAt?: unknown;
  closedAt?: unknown;
  blockedBecause?: string[];
}

/** Before or after: the tracked fields of every document in scope. */
export interface DisputeSnapshot {
  order: Fields | null;
  registrations: Map<string, Fields | null>;
  otherOrders: Map<string, Fields | null>;
  entitlements: Map<string, Fields | null>;
}

function pick(data: Fields | undefined, fields: string[]): Fields | null {
  if (!data) return null;
  const out: Fields = {};
  for (const k of fields) if (k in data && data[k] !== undefined) out[k] = data[k];
  return out;
}

/** A comparable string for Firestore values: timestamps by instant, keys sorted. */
export function canon(v: unknown): string {
  const walk = (x: unknown): unknown => {
    if (x instanceof Timestamp) return { $ts: x.toMillis() };
    if (x instanceof Date) return { $ts: x.getTime() };
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === 'object') {
      const o = x as Record<string, unknown>;
      return Object.fromEntries(Object.keys(o).sort().map((k) => [k, walk(o[k])]));
    }
    return x ?? null;
  };
  return JSON.stringify(walk(v));
}

/**
 * The documents the dispute path can write, by id. Read before it runs, so
 * the same ids are read again after.
 */
export interface DisputeScope {
  orderId: string;
  registrationIds: string[];
  otherOrderIds: string[];
  /** `uid/kind` of each order grant held by somebody on the order. */
  entitlementPaths: string[];
}

export async function disputeScope(store: Firestore, orderId: string): Promise<DisputeScope> {
  const order = (await store.collection(COLLECTIONS.orders).doc(orderId).get()).data() as OrderDoc | undefined;
  const scope: DisputeScope = { orderId, registrationIds: [], otherOrderIds: [], entitlementPaths: [] };
  if (!order) return scope;

  const starts = order.registrationIds?.length
    ? [...order.registrationIds]
    : order.email
      ? [registrationId(normaliseEmail(order.email))]
      : [];
  const rids = new Set<string>();
  for (const start of starts) {
    rids.add(start);
    const holder = await currentHolder(store, start).catch(() => null);
    if (holder) rids.add(holder.id);
  }

  const others = new Set<string>();
  const uids = new Set<string>();
  for (const rid of rids) {
    const reg = (await store.collection(COLLECTIONS.registrations).doc(rid).get()).data() as RegistrationDoc | undefined;
    if (!reg) continue;
    for (const e of reg.extras ?? []) if (e.orderId && e.orderId !== orderId) others.add(e.orderId);
    if (reg.email) uids.add(registrationId(normaliseEmail(reg.email)));
  }

  const paths: string[] = [];
  for (const uid of uids) {
    const snap = await store
      .collection(COLLECTIONS.users)
      .doc(uid)
      .collection(SUBCOLLECTIONS.entitlements)
      .where('source', '==', 'order')
      .get();
    for (const d of snap.docs) paths.push(`${uid}/${d.id}`);
  }

  return { orderId, registrationIds: [...rids], otherOrderIds: [...others], entitlementPaths: paths };
}

export async function snapshotScope(store: Firestore, scope: DisputeScope): Promise<DisputeSnapshot> {
  const read = async (col: string, id: string) => (await store.collection(col).doc(id).get()).data() as Fields | undefined;
  const regs = new Map<string, Fields | null>();
  for (const id of scope.registrationIds) regs.set(id, pick(await read(COLLECTIONS.registrations, id), REG_FIELDS));
  const others = new Map<string, Fields | null>();
  for (const id of scope.otherOrderIds) others.set(id, pick(await read(COLLECTIONS.orders, id), OTHER_ORDER_FIELDS));
  const ents = new Map<string, Fields | null>();
  for (const path of scope.entitlementPaths) {
    const [uid, kind] = path.split('/') as [string, string];
    const data = (
      await store.collection(COLLECTIONS.users).doc(uid).collection(SUBCOLLECTIONS.entitlements).doc(kind).get()
    ).data() as Fields | undefined;
    ents.set(path, data ?? null);
  }
  return {
    order: pick(await read(COLLECTIONS.orders, scope.orderId), ORDER_FIELDS),
    registrations: regs,
    otherOrders: others,
    entitlements: ents,
  };
}

/**
 * A replay of `dispute.created` for a dispute that has already closed (won,
 * or closed before it was seen open) must not withdraw anything.
 */
export async function disputeAlreadyClosed(store: Firestore, disputeId: string): Promise<HoldState | null> {
  const hold = (await store.collection(DISPUTE_HOLDS).doc(disputeId).get()).data() as DisputeHoldDoc | undefined;
  return hold && hold.state !== 'open' ? hold.state : null;
}

/**
 * Write the hold, on the delivery of `dispute.created` that withdrew the
 * tickets. `create`, so a racing second write cannot replace the first.
 */
export async function recordDisputeHold(
  store: Firestore,
  input: {
    disputeId: string;
    orderId: string;
    before: DisputeSnapshot;
    after: DisputeSnapshot;
    seatsReturned: { ticketTypeId: string; quantity: number }[];
    appAccessEnded: string[];
    /** Badges the webhook reports cancelled, to spot any outside the snapshot. */
    cancelled: string[];
  },
): Promise<void> {
  const changes = (b: Map<string, Fields | null>, a: Map<string, Fields | null>): DocChange[] => {
    const out: DocChange[] = [];
    for (const [id, before] of b) {
      const after = a.get(id) ?? null;
      // A document that vanished is not one a restore can put back field by field.
      if (!before || !after || canon(before) === canon(after)) continue;
      out.push({ id, before, after });
    }
    return out;
  };

  const entitlements: EntitlementChange[] = [];
  for (const [path, before] of input.before.entitlements) {
    if (!before) continue;
    if (canon(before) === canon(input.after.entitlements.get(path) ?? null)) continue;
    const [uid, kind] = path.split('/') as [string, string];
    entitlements.push({ uid, kind, before });
  }

  const hold: DisputeHoldDoc = {
    eventId: EVENT_ID,
    disputeId: input.disputeId,
    orderId: input.orderId,
    state: 'open',
    order: { before: input.before.order ?? {}, after: input.after.order ?? {} },
    registrations: changes(input.before.registrations, input.after.registrations),
    otherOrders: changes(input.before.otherOrders, input.after.otherOrders),
    entitlements,
    seatsReturned: input.seatsReturned,
    appAccessEnded: input.appAccessEnded,
    unrecorded: input.cancelled.filter((id) => !input.before.registrations.has(id)),
    openedAt: FieldValue.serverTimestamp(),
  };
  await store.collection(DISPUTE_HOLDS).doc(input.disputeId).create(hold);
}

export type RestoreOutcome =
  | {
      outcome: 'restored';
      registrationIds: string[];
      seatsReturned: { ticketTypeId: string; quantity: number }[];
      /** Tiers in `seatsReturned` that no longer exist, so no seat was counted on them. */
      seatsUncounted: string[];
      appAccessEnded: string[];
      entitlements: EntitlementChange[];
      unrecorded: string[];
    }
  /** Something changed after the dispute opened; nothing was restored. */
  | { outcome: 'blocked'; because: string[] }
  /** The dispute withdrew tickets but left no hold: from before T599, or its write failed. */
  | { outcome: 'unrecorded'; orderStatus: string }
  /** No hold and nothing withdrawn: `created` has not arrived, or it changed nothing. */
  | { outcome: 'nothing' }
  /** A replay: this dispute was already closed. */
  | { outcome: 'already'; state: HoldState };

function revert(before: Fields, fields: string[]): Fields {
  const out: Fields = {};
  for (const k of fields) out[k] = k in before ? before[k] : FieldValue.delete();
  return out;
}

/**
 * Put back what the dispute took, once, and only if nothing else has touched
 * it since. The seats the dispute gave back are counted as sold again in the
 * same transaction that closes the hold (T604 #1): a crash between the two
 * used to leave the hold `restored` and the counts low, and a Stripe retry
 * then saw `already` and never fixed them, so a tier could oversell. App
 * access and grants are the caller's, from the result; both are idempotent.
 */
export async function restoreWonDispute(
  store: Firestore,
  input: { disputeId: string; orderId: string },
): Promise<RestoreOutcome> {
  const holdRef = store.collection(DISPUTE_HOLDS).doc(input.disputeId);
  const orderRef = store.collection(COLLECTIONS.orders).doc(input.orderId);

  return store.runTransaction(async (tx): Promise<RestoreOutcome> => {
    const hold = (await tx.get(holdRef)).data() as DisputeHoldDoc | undefined;

    if (!hold) {
      const order = (await tx.get(orderRef)).data() as OrderDoc | undefined;
      const withdrawn = order?.status === 'cancelled' && Boolean(order.disputedAt);
      tx.create(holdRef, {
        eventId: EVENT_ID,
        disputeId: input.disputeId,
        orderId: input.orderId,
        state: withdrawn ? 'won_unrecorded' : 'closed_before_open',
        closedAt: FieldValue.serverTimestamp(),
      } satisfies DisputeHoldDoc);
      return withdrawn ? { outcome: 'unrecorded', orderStatus: order!.status } : { outcome: 'nothing' };
    }
    if (hold.state !== 'open') return { outcome: 'already', state: hold.state };

    const regs = hold.registrations ?? [];
    const others = hold.otherOrders ?? [];
    const order = (await tx.get(orderRef)).data() as Fields | undefined;
    const regNow = await Promise.all(
      regs.map(async (c) => (await tx.get(store.collection(COLLECTIONS.registrations).doc(c.id))).data() as Fields | undefined),
    );
    const otherNow = await Promise.all(
      others.map(async (c) => (await tx.get(store.collection(COLLECTIONS.orders).doc(c.id))).data() as Fields | undefined),
    );
    // Read before any write, as a transaction requires. A tier deleted since
    // the sale is skipped rather than failing the restore.
    const seats = hold.seatsReturned ?? [];
    const tierIds = [...new Set(seats.map((l) => l.ticketTypeId))];
    const tierExists = new Map(
      await Promise.all(
        tierIds.map(async (id) => [id, (await tx.get(store.collection(COLLECTIONS.ticketTypes).doc(id))).exists] as const),
      ),
    );

    const because: string[] = [];
    if (!order) because.push('the order no longer exists');
    else if (canon(pick(order, ORDER_FIELDS)) !== canon(hold.order?.after ?? {})) {
      because.push(`the order is now ${String(order.status)}`);
    }
    regs.forEach((c, i) => {
      if (canon(pick(regNow[i], REG_FIELDS)) !== canon(c.after)) because.push(`ticket ${c.id} changed`);
    });
    others.forEach((c, i) => {
      if (canon(pick(otherNow[i], OTHER_ORDER_FIELDS)) !== canon(c.after)) because.push(`order ${c.id} changed`);
    });

    if (because.length) {
      tx.update(holdRef, { state: 'blocked', blockedBecause: because, closedAt: FieldValue.serverTimestamp() });
      return { outcome: 'blocked', because };
    }

    const now = FieldValue.serverTimestamp();
    tx.update(orderRef, { ...revert(hold.order?.before ?? {}, ORDER_FIELDS), updatedAt: now });
    for (const c of regs) {
      tx.update(store.collection(COLLECTIONS.registrations).doc(c.id), { ...revert(c.before, REG_FIELDS), updatedAt: now });
    }
    for (const c of others) {
      tx.update(store.collection(COLLECTIONS.orders).doc(c.id), { ...revert(c.before, OTHER_ORDER_FIELDS), updatedAt: now });
    }
    for (const line of seats) {
      if (!tierExists.get(line.ticketTypeId) || !(line.quantity > 0)) continue;
      tx.update(store.collection(COLLECTIONS.ticketTypes).doc(line.ticketTypeId), {
        quantitySold: FieldValue.increment(line.quantity),
        updatedAt: now,
      });
    }
    tx.update(holdRef, { state: 'restored', closedAt: now });

    return {
      outcome: 'restored',
      registrationIds: regs.map((c) => c.id),
      seatsReturned: seats,
      seatsUncounted: tierIds.filter((id) => !tierExists.get(id)),
      appAccessEnded: hold.appAccessEnded ?? [],
      entitlements: hold.entitlements ?? [],
      unrecorded: hold.unrecorded ?? [],
    };
  });
}

/**
 * Give back the grants the dispute withdrew: this order is added back to the
 * grant, or the grant is written again as it was. A grant that is no longer
 * an order grant (an organizer comped it since) is left alone. Idempotent.
 */
export async function restoreEntitlements(
  store: Firestore,
  orderId: string,
  changes: EntitlementChange[],
): Promise<number> {
  let restored = 0;
  for (const c of changes) {
    const ref = store.collection(COLLECTIONS.users).doc(c.uid).collection(SUBCOLLECTIONS.entitlements).doc(c.kind);
    const wrote = await store.runTransaction(async (tx) => {
      const now = (await tx.get(ref)).data() as (Fields & { source?: string; orders?: string[] }) | undefined;
      if (!now) {
        tx.set(ref, c.before);
        return true;
      }
      if (now.source !== 'order') return false;
      const hadOrder = ((c.before.orders as string[] | undefined) ?? []).includes(orderId);
      if (!hadOrder || (now.orders ?? []).includes(orderId)) return false;
      tx.update(ref, { orders: [...(now.orders ?? []), orderId] });
      return true;
    });
    if (wrote) restored += 1;
  }
  return restored;
}
