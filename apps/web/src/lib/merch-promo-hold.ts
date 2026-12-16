import 'server-only';

import { randomBytes } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID, type OrderDoc } from '@kgc/shared';
import { db } from './firestore';
import { orderIdFor } from './registrations';
import { heldPastLimit, holdStep, merchPromoHoldId, sessionVerdict, type MerchPromoHoldDoc } from './merch-promo-hold-core';

/**
 * The hold on a free-item code per ticket on the merch page (T594). The rules
 * are in `merch-promo-hold-core.ts`; this is the Firestore and Stripe half.
 */

/** The two Stripe calls a hold needs, passed in so the race can be tested. */
export interface HoldSessions {
  retrieve(id: string): Promise<{ status: string | null }>;
  expire(id: string): Promise<unknown>;
}

export type ReserveResult = { ok: true; nonce: string } | { ok: false; reason: 'used' | 'busy' };

function holdRef(registrationId: string, code: string) {
  return db().collection(COLLECTIONS.merchPromoHolds).doc(merchPromoHoldId(registrationId, code));
}

async function orderStatus(sessionId: string): Promise<string | undefined> {
  const snap = await db().collection(COLLECTIONS.orders).doc(orderIdFor(sessionId)).get();
  return (snap.data() as OrderDoc | undefined)?.status;
}

/** Stripe's "no such checkout session": `resource_missing`. */
function isNoSuchSession(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === 'resource_missing';
}

/** Where the held session stands once we have done what we can: expired it if it was open. */
async function settleHeldSession(sessionId: string, sessions: HoldSessions): Promise<'free' | 'used'> {
  const status = (await sessions.retrieve(sessionId)).status;
  const first = sessionVerdict(status, status === 'complete' ? await orderStatus(sessionId) : undefined);
  if (first !== 'expire') return first;
  try {
    await sessions.expire(sessionId);
    return 'free';
  } catch (expireErr) {
    // Stripe has lost it: say so, so the caller can apply the time limit.
    if (isNoSuchSession(expireErr)) throw expireErr;
    // Paid, or expired by Stripe or another request, in the meantime: ask again.
    const now = (await sessions.retrieve(sessionId)).status;
    const v = sessionVerdict(now, now === 'complete' ? await orderStatus(sessionId) : undefined);
    if (v === 'expire') throw new Error(`Stripe would not expire checkout session ${sessionId}`);
    return v;
  }
}

/**
 * Take the hold for this holder and code, or say why not. Call before the
 * Stripe session is made; then `attachMerchPromoSession`, or
 * `releaseMerchPromo` if no session was made. Throws when Firestore or Stripe
 * cannot be reached, and the caller refuses the checkout.
 */
export async function reserveMerchPromo(input: {
  registrationId: string;
  code: string;
  sessions: HoldSessions;
  nowMs?: () => number;
}): Promise<ReserveResult> {
  const ref = holdRef(input.registrationId, input.code);
  const now = input.nowMs ?? Date.now;
  const nonce = randomBytes(12).toString('hex');
  const taken = (): MerchPromoHoldDoc & { updatedAt: FieldValue } => ({
    eventId: EVENT_ID,
    registrationId: input.registrationId,
    code: input.code.toUpperCase(),
    state: 'starting',
    nonce,
    startedAtMs: now(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  // A few rounds: another request can change the hold while we ask Stripe.
  for (let round = 0; round < 4; round++) {
    const step = await db().runTransaction(async (tx) => {
      const hold = (await tx.get(ref)).data() as MerchPromoHoldDoc | undefined;
      const s = holdStep(hold, now());
      if (s.kind === 'take') tx.set(ref, taken());
      return { ...s, seenNonce: hold?.nonce, seenStartedAtMs: hold?.startedAtMs ?? 0 };
    });
    if (step.kind === 'take') return { ok: true, nonce };
    if (step.kind === 'busy') return { ok: false, reason: 'busy' };

    let verdict: 'free' | 'used';
    try {
      verdict = await settleHeldSession(step.sessionId, input.sessions);
    } catch (err) {
      /*
       * Stripe no longer knows the held session (another key, mode or
       * account). Past the hold's time limit that session has expired, so
       * the hold is free; before it, refuse for now (T601). Only on "no such
       * session": an outage or any other error keeps refusing, because
       * there Stripe may still hold a paid session whose order is late.
       */
      if (!isNoSuchSession(err) || !heldPastLimit(step.seenStartedAtMs, now())) throw err;
      verdict = 'free';
    }
    if (verdict === 'used') return { ok: false, reason: 'used' };
    // Free: take it over, but only if nobody else has since.
    const won = await db().runTransaction(async (tx) => {
      const hold = (await tx.get(ref)).data() as MerchPromoHoldDoc | undefined;
      if (hold && (hold.nonce !== step.seenNonce || hold.sessionId !== step.sessionId)) return false;
      tx.set(ref, taken());
      return true;
    });
    if (won) return { ok: true, nonce };
  }
  return { ok: false, reason: 'busy' };
}

/** Record the session this request made. False when the hold is no longer ours. */
export async function attachMerchPromoSession(input: {
  registrationId: string;
  code: string;
  nonce: string;
  sessionId: string;
}): Promise<boolean> {
  const ref = holdRef(input.registrationId, input.code);
  return db().runTransaction(async (tx) => {
    const hold = (await tx.get(ref)).data() as MerchPromoHoldDoc | undefined;
    if (!hold || hold.nonce !== input.nonce) return false;
    tx.update(ref, { state: 'open', sessionId: input.sessionId, updatedAt: FieldValue.serverTimestamp() });
    return true;
  });
}

/**
 * Let the hold go: by the request that took it (its `nonce`), when no session
 * was made, or by the session it names (`sessionId`), when that session
 * expired. Anything else holding it now is left alone, so a late or replayed
 * `checkout.session.expired` never frees a newer session's hold.
 */
export async function releaseMerchPromo(input: {
  registrationId: string;
  code: string;
  nonce?: string;
  sessionId?: string;
}): Promise<boolean> {
  const ref = holdRef(input.registrationId, input.code);
  return db().runTransaction(async (tx) => {
    const hold = (await tx.get(ref)).data() as MerchPromoHoldDoc | undefined;
    if (!hold) return false;
    const mine = input.nonce ? hold.nonce === input.nonce : Boolean(input.sessionId) && hold.sessionId === input.sessionId;
    if (!mine) return false;
    tx.delete(ref);
    return true;
  });
}
