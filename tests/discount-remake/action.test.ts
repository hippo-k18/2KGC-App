/**
 * "Remake code at today's price" says what happened (T601). The message that
 * the old code was left off must survive on the real page, so that path does
 * not refresh the list under the button; every other path does.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const M = vi.hoisted(() => ({ remake: vi.fn(), revalidate: vi.fn(), audit: vi.fn(async () => undefined) }));
vi.mock('next/cache', () => ({ revalidatePath: M.revalidate }));
vi.mock('@/lib/auth', () => ({ requireOrganizer: async () => 'org@kgc.test' }));
vi.mock('@/lib/audit', () => ({ appendAudit: M.audit }));
vi.mock('@/lib/errors', () => ({ recordError: () => undefined }));
vi.mock('@/lib/stripe', () => ({ discountsEnabled: () => true }));
vi.mock('@/lib/discount-codes', () => ({ remakeFreeItemCode: M.remake, createDiscountCode: vi.fn(), setDiscountCodeActive: vi.fn() }));

import { COLLECTIONS } from '@kgc/shared';
import { RemakeFailed, RemakeRefused } from '@/lib/discount-codes-core';
import { db } from '@/lib/firestore';
import { remakeFreeItemCodeAction } from '@/app/(dash)/tickets/ticket-setup/discount-codes/actions';

if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Run with npm run test:merch-promo-hold (needs the emulator).');

const form = () => {
  const f = new FormData();
  f.set('id', 'promo_old');
  return f;
};

beforeEach(async () => {
  M.remake.mockReset();
  M.revalidate.mockClear();
  for (const d of (await db().collection(COLLECTIONS.discountCodeRemakes).get()).docs) await d.ref.delete();
});

describe('Remake on the real page (T601)', () => {
  it('a rollback that left the code off returns the warning and does not refresh the list away from it', async () => {
    M.remake.mockRejectedValueOnce(new RemakeFailed('Stripe 500', true, 'ALUMNI'));
    const out = await remakeFreeItemCodeAction({}, form());
    expect(out.error).toBe(
      'Stripe refused the new code (Stripe 500), and switching the old one back on failed too. ALUMNI is now OFF and buyers cannot use it. Reload this page and turn it on.',
    );
    expect(M.revalidate).not.toHaveBeenCalled();
  });

  it('every other outcome refreshes the list', async () => {
    M.remake.mockRejectedValueOnce(new RemakeFailed('Stripe 500', false, 'ALUMNI'));
    expect((await remakeFreeItemCodeAction({}, form())).error).toMatch(/unchanged/);
    M.remake.mockRejectedValueOnce(new RemakeRefused('This code has expired.'));
    expect(await remakeFreeItemCodeAction({}, form())).toEqual({ error: 'This code has expired.' });
    M.remake.mockResolvedValueOnce('ALUMNI');
    expect((await remakeFreeItemCodeAction({}, form())).ok).toBe(true);
    expect(M.revalidate).toHaveBeenCalledTimes(3);
  });
});
