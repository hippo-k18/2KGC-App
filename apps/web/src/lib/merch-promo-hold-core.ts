import { CHECKOUT_LIFE_MS } from './checkout-expiry';

/**
 * One free item per ticket on the merch page (T594), the pure half.
 *
 * `promoUsedByHolder` reads paid orders, so two merch sessions opened before
 * either was paid (two tabs, or one abandoned and one new) both passed it and
 * both could be paid: two free shirts for one ticket. So a holder takes a hold
 * on the code before the Stripe session is made, `merchPromoHolds/{holder}__{code}`,
 * in a transaction, and only one session per holder and code can be open:
 *
 * - no hold: take it (`starting`), make the session, then record its id (`open`);
 * - `starting`: another request is making its session right now, so refuse.
 *   A `starting` hold whose request died is taken over only once any session
 *   it could have made has expired (`STARTING_HOLD_MS`);
 * - `open`: ask Stripe about that session. Expired, or still open and now
 *   expired by us, frees the hold for this request. Paid means the free item
 *   is spent, unless its order was refunded or cancelled.
 *
 * So starting again cancels the earlier unpaid session, and an expired
 * session releases the hold whether or not its webhook ever arrives.
 */

export interface MerchPromoHoldDoc {
  eventId: string;
  registrationId: string;
  code: string;
  state: 'starting' | 'open';
  /** Which request holds it; only that request may attach its session or release it. */
  nonce: string;
  startedAtMs: number;
  sessionId?: string;
}

/**
 * How long a `starting` hold is honoured: past a session's whole life, so a
 * request that died after Stripe made its session cannot leave that session
 * payable beside a new one.
 */
export const STARTING_HOLD_MS = CHECKOUT_LIFE_MS + 5 * 60_000;

/**
 * Whether a hold taken at `startedAtMs` is past its time limit. Any session
 * made under it has expired by then (its life is shorter than the limit), so
 * the hold can never lock a ticket out for longer than this, even when Stripe
 * cannot find the session any more (T601).
 */
export function heldPastLimit(startedAtMs: number, nowMs: number): boolean {
  return nowMs - startedAtMs >= STARTING_HOLD_MS;
}

export function merchPromoHoldId(registrationId: string, code: string): string {
  return `${registrationId}__${code.toUpperCase()}`;
}

export type HoldStep = { kind: 'take' } | { kind: 'busy' } | { kind: 'check'; sessionId: string };

/** What a request may do with the hold it found. */
export function holdStep(hold: MerchPromoHoldDoc | undefined, nowMs: number): HoldStep {
  if (!hold) return { kind: 'take' };
  if (hold.state === 'open' && hold.sessionId) return { kind: 'check', sessionId: hold.sessionId };
  if (!heldPastLimit(hold.startedAtMs ?? 0, nowMs)) return { kind: 'busy' };
  return { kind: 'take' };
}

/**
 * What the held session's state means for a new request. `orderStatus` is the
 * paid session's order, or undefined when none is written yet (its webhook
 * may still be on the way, so a paid session with no order counts as used).
 */
export function sessionVerdict(
  status: string | null | undefined,
  orderStatus?: string,
): 'free' | 'used' | 'expire' {
  if (status === 'expired') return 'free';
  if (status === 'open') return 'expire';
  if (status === 'complete') {
    return orderStatus === 'refunded' || orderStatus === 'cancelled' ? 'free' : 'used';
  }
  // Anything Stripe adds later: err toward no second free item.
  return 'used';
}
