'use server';

import { randomBytes } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { appendAudit } from '@/lib/audit';
import { requireOrganizer } from '@/lib/auth';
import { createDiscountCode, remakeFreeItemCode, setDiscountCodeActive } from '@/lib/discount-codes';
import { RemakeFailed, remakeErrorMessage } from '@/lib/discount-codes-core';
import { claimRemake, finishRemake } from '@/lib/discount-code-remake-lock';
import { recordError } from '@/lib/errors';
import { db } from '@/lib/firestore';
import { ROUTES } from '@/lib/nav';
import { discountsEnabled } from '@/lib/stripe';
import { fromWallClock } from '@/lib/time';

/**
 * Creating and retiring discount codes.
 *
 * Both write to Stripe rather than Firestore, because Stripe is what actually
 * validates a code at checkout. A mirror here could only ever disagree with it.
 */

export interface CodeState {
  ok?: boolean;
  message?: string;
  error?: string;
}

/** Stripe accepts more than this; letters and digits are what people can dictate on a call. */
const CODE = /^[A-Za-z0-9_-]{3,40}$/;

export async function createDiscountCodeAction(
  _prev: CodeState,
  formData: FormData,
): Promise<CodeState> {
  const actor = await requireOrganizer();

  if (!discountsEnabled()) {
    return { error: 'No Stripe discount key is configured, so codes cannot be created from here.' };
  }

  const code = String(formData.get('code') ?? '').trim();
  const kind = String(formData.get('kind') ?? 'percent');
  const valueRaw = String(formData.get('value') ?? '').trim();
  const maxRaw = String(formData.get('maxRedemptions') ?? '').trim();
  const expiresRaw = String(formData.get('expiresAt') ?? '').trim();
  const tierIds = [...new Set(formData.getAll('tier').map((v) => String(v)).filter(Boolean))];

  if (!CODE.test(code)) {
    return { error: 'Use 3–40 letters, digits, hyphens or underscores, no spaces.' };
  }

  // One free merch item (T582): no amount to type, and a cap is required.
  const freeItemId = kind === 'free-item' ? String(formData.get('freeItem') ?? '').trim() : '';
  if (kind === 'free-item' && !freeItemId) return { error: 'Choose the merch item this code gives away.' };
  if (kind === 'free-item' && maxRaw === '') {
    return { error: 'Set a redemption limit: how many free items this code can give away in total.' };
  }

  const value = freeItemId ? 0 : Number(valueRaw);
  if (!freeItemId && (!Number.isFinite(value) || value <= 0)) return { error: 'Enter a discount amount.' };

  if (kind === 'percent' && (value > 100 || !Number.isInteger(value))) {
    return { error: 'A percentage must be a whole number up to 100.' };
  }

  const maxRedemptions = maxRaw === '' ? undefined : Number(maxRaw);
  if (maxRedemptions !== undefined && (!Number.isInteger(maxRedemptions) || maxRedemptions < 1)) {
    return { error: 'Redemption limit must be a whole number, or blank for unlimited.' };
  }

  let expiresAt: Date | undefined;
  if (expiresRaw) {
    // Typed as New York wall time. A bare `new Date()` on the UTC droplet
    // would end a code four or five hours early.
    expiresAt = fromWallClock(expiresRaw).toDate();
    if (Number.isNaN(expiresAt.getTime())) return { error: 'That expiry date is not valid.' };
    if (expiresAt.getTime() < Date.now()) return { error: 'That expiry date is in the past.' };
  }

  try {
    const created = await createDiscountCode({
      code,
      percentOff: kind === 'percent' ? value : undefined,
      // Entered in whole dollars, stored in cents — the same rule the ticket
      // price field follows, and for the same reason.
      amountOffCents: kind === 'amount' ? Math.round(value * 100) : undefined,
      currency: 'usd',
      maxRedemptions,
      expiresAt,
      tierIds: freeItemId ? [] : tierIds,
      ...(freeItemId ? { freeItemId } : {}),
    });

    await appendAudit({
      actor,
      action: 'discountCode.create',
      targetPath: `stripe/promotionCodes/${created}`,
      targetId: created,
      before: {},
      after: {
        code: created,
        kind,
        value,
        maxRedemptions,
        expiresAt: expiresRaw || null,
        ...(freeItemId ? { freeItemId } : { tierIds }),
      },
    });

    revalidatePath(ROUTES.discountCodes);
    return { ok: true, message: `Created ${created}. It works at checkout immediately.` };
  } catch (err) {
    recordError('discountCode.create', err);
    // Stripe's own message is the useful one here — "code already exists" is
    // the common failure and only Stripe knows it.
    return { error: err instanceof Error ? err.message : 'Stripe refused that code.' };
  }
}

export async function toggleDiscountCodeAction(formData: FormData): Promise<void> {
  const actor = await requireOrganizer();
  const id = String(formData.get('id') ?? '').trim();
  const active = String(formData.get('active') ?? '') === 'true';
  if (!id || !discountsEnabled()) return;

  try {
    await setDiscountCodeActive(id, !active);
    await appendAudit({
      actor,
      action: 'discountCode.update',
      targetPath: `stripe/promotionCodes/${id}`,
      targetId: id,
      before: { active },
      after: { active: !active },
    });
  } catch (err) {
    recordError('discountCode.toggle', err);
  }

  revalidatePath(ROUTES.discountCodes);
}

export interface RemakeState {
  ok?: boolean;
  message?: string;
  error?: string;
}

/**
 * "Remake code" on a free-item code whose amount no longer matches the item's
 * price (T594): same code text, the item's price now, what is left of the cap.
 *
 * Says what happened (T601): a refusal (expired, used up, already matching),
 * a Stripe failure, and above all a failed rollback that left the old code
 * switched off. One remake per code at a time, so a double click cannot run
 * two (`discount-code-remake-lock.ts`).
 */
export async function remakeFreeItemCodeAction(_prev: RemakeState, formData: FormData): Promise<RemakeState> {
  const actor = await requireOrganizer();
  const id = String(formData.get('id') ?? '').trim();
  if (!id) return { error: 'No code was named.' };
  if (!discountsEnabled()) return { error: 'No Stripe discount key is configured, so codes cannot be remade from here.' };

  const nonce = randomBytes(12).toString('hex');
  let claim;
  try {
    claim = await claimRemake(db(), id, nonce, Date.now());
  } catch (err) {
    recordError('discountCode.remake', err);
    return { error: 'Could not start the remake just now. Nothing was changed. Please try again.' };
  }
  if (claim === 'running') return { error: 'This code is already being remade. Wait a moment and reload the page.' };
  if (claim === 'done') {
    revalidatePath(ROUTES.discountCodes);
    return { ok: true, message: 'This code has already been remade. Reload the page to see the new one.' };
  }

  let code: string;
  try {
    code = await remakeFreeItemCode(id);
  } catch (err) {
    recordError('discountCode.remake', err);
    await finishRemake(db(), id, nonce, null).catch((e) => recordError('discountCode.remake', e));
    /*
     * Not when the old code was left off: a refresh would re-render the list
     * under the button and could drop the one message that says so (T601).
     * The message asks for a reload instead.
     */
    if (!(err instanceof RemakeFailed && err.oldCodeOff)) revalidatePath(ROUTES.discountCodes);
    return { error: remakeErrorMessage(err) };
  }
  await finishRemake(db(), id, nonce, code).catch((e) => recordError('discountCode.remake', e));

  await appendAudit({
    actor,
    action: 'discountCode.remake',
    targetPath: `stripe/promotionCodes/${id}`,
    targetId: id,
    before: { id },
    after: { code, remadeFrom: id },
  });

  revalidatePath(ROUTES.discountCodes);
  return { ok: true, message: `Remade ${code} at today's price. The old code is off.` };
}
