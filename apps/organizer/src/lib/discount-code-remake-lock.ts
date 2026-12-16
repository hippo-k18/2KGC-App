import type { Firestore } from 'firebase-admin/firestore';
import { COLLECTIONS } from '@kgc/shared';

/**
 * One remake at a time per discount code (T601).
 *
 * A double click on Remake sent two server actions. The second read the old
 * code before the first had switched it off, made a second coupon, and then
 * relied on Stripe refusing a second active code with the same text, and its
 * rollback could switch the old code back on beside the new one. So a remake
 * first claims `discountCodeRemakes/{promoId}` in a transaction: a running
 * claim refuses the second click, and a finished one answers "already
 * remade" for as long as the page still shows the old row.
 *
 * No server-only import and the store passed in, so it runs against the
 * emulator in tests.
 */

export interface RemakeLockDoc {
  promoId: string;
  state: 'running' | 'done';
  nonce: string;
  startedAtMs: number;
  /** The code text, once remade. */
  code?: string;
}

/** A running claim whose request died is taken over after this. Longer than any remake. */
export const REMAKE_LOCK_MS = 2 * 60_000;

export type RemakeClaim = 'claimed' | 'running' | 'done';

export function remakeLockStep(lock: RemakeLockDoc | undefined, nowMs: number): RemakeClaim {
  if (!lock) return 'claimed';
  if (lock.state === 'done') return 'done';
  return nowMs - lock.startedAtMs < REMAKE_LOCK_MS ? 'running' : 'claimed';
}

const ref = (db: Firestore, promoId: string) => db.collection(COLLECTIONS.discountCodeRemakes).doc(promoId);

export async function claimRemake(db: Firestore, promoId: string, nonce: string, nowMs: number): Promise<RemakeClaim> {
  return db.runTransaction(async (tx) => {
    const lock = (await tx.get(ref(db, promoId))).data() as RemakeLockDoc | undefined;
    const step = remakeLockStep(lock, nowMs);
    if (step === 'claimed') tx.set(ref(db, promoId), { promoId, state: 'running', nonce, startedAtMs: nowMs } satisfies RemakeLockDoc);
    return step;
  });
}

/** Done with the code it made, or, when nothing was made, gone so the organizer can try again. */
export async function finishRemake(db: Firestore, promoId: string, nonce: string, code: string | null): Promise<void> {
  await db.runTransaction(async (tx) => {
    const lock = (await tx.get(ref(db, promoId))).data() as RemakeLockDoc | undefined;
    if (!lock || lock.nonce !== nonce) return;
    if (code) tx.update(ref(db, promoId), { state: 'done', code });
    else tx.delete(ref(db, promoId));
  });
}
