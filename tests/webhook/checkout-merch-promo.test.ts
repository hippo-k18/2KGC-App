/**
 * The alumni T-shirt code at ticket checkout (T582). Stripe's code box takes
 * the code; fulfilment learns from the expanded promotion code that it is a
 * merch code, and records the free shirt on its own $0 line, so the ticket's
 * share of the payment is the ticket's price and not the ticket less a shirt.
 *
 * Run with: npm run test:webhook
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  fulfilOrder: vi.fn(async (input: unknown) => input),
  retrieve: vi.fn(),
}));

vi.mock('@/lib/fulfil-order', () => ({ fulfilOrder: mocks.fulfilOrder }));
vi.mock('@/lib/referral-capture', () => ({ referralFromMetadata: () => ({}) }));
vi.mock('@/lib/stripe', () => ({ stripe: () => ({ checkout: { sessions: { retrieve: mocks.retrieve } } }) }));
vi.mock('@/lib/merch', () => ({
  merchFromMetadata: async () => [
    { itemId: 'socks', name: 'KGC socks', quantity: 1, unitPriceCents: 1500 },
    { itemId: 'tshirt', name: 'T-shirt', optionId: 'et-al', optionLabel: 'Et al.', size: 'M', quantity: 2, unitPriceCents: 3500 },
  ],
}));

import { chargedMerch, fulfilCheckoutSession } from '../../apps/web/src/lib/checkout-fulfil';

// Main Conference $799 + socks $15 + two shirts $70, one shirt free: $849.
const session = {
  id: 'cs_ticket',
  payment_status: 'paid',
  customer_details: { email: 'ada@example.com', name: 'Ada' },
  payment_intent: 'pi_1',
  amount_total: 84900,
  amount_subtotal: 88400,
  currency: 'usd',
  total_details: { amount_tax: 0, amount_discount: 3500 },
  metadata: { source: 'kgc-web', tier: 'main-conference', name: 'Ada', merchRef: 'mc_1' },
} as never;
const ours = { tierId: 'main-conference', ticketType: 'Main Conference' } as never;
const promo = (metadata: Record<string, string>) => ({
  payment_intent: { latest_charge: 'ch_1' },
  discounts: [{ promotion_code: { code: 'ALUMNI', metadata } }],
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('fulfilCheckoutSession with a merch promo code (T582)', () => {
  it('passes the shirt at $0 so the ticket keeps its full share', async () => {
    mocks.retrieve.mockResolvedValue(promo({ kgcEvent: 'kgc-2027', kgcFreeItem: 'tshirt' }));
    await fulfilCheckoutSession({ session, ours, email: 'ada@example.com', origin: 'https://www.knowledgegraph.tech' });
    const input = mocks.fulfilOrder.mock.calls[0]![0] as { merch: { unitPriceCents: number; quantity: number }[]; promotionCode: string; amountCents: number };
    expect(input.promotionCode).toBe('ALUMNI');
    expect(input.merch).toEqual([
      { itemId: 'socks', name: 'KGC socks', quantity: 1, unitPriceCents: 1500 },
      { itemId: 'tshirt', name: 'T-shirt', optionId: 'et-al', optionLabel: 'Et al.', size: 'M', quantity: 1, unitPriceCents: 3500 },
      { itemId: 'tshirt', name: 'T-shirt', optionId: 'et-al', optionLabel: 'Et al.', size: 'M', quantity: 1, unitPriceCents: 0, promotionCode: 'ALUMNI' },
    ]);
    // fulfil-order takes merch off the payment before splitting it between seats.
    const merchCents = input.merch.reduce((n, l) => n + l.quantity * l.unitPriceCents, 0);
    expect(input.amountCents - merchCents).toBe(79900);
  });

  it('leaves merch at its price for a ticket code or another event\'s code', async () => {
    for (const reply of [
      promo({ kgcEvent: 'kgc-2027' }),
      promo({ kgcEvent: 'other', kgcFreeItem: 'tshirt' }),
    ]) {
      mocks.fulfilOrder.mockClear();
      mocks.retrieve.mockReturnValue(reply instanceof Promise ? reply : Promise.resolve(reply));
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
      await fulfilCheckoutSession({ session, ours, email: 'ada@example.com', origin: 'https://x.test' });
      spy.mockRestore();
      const input = mocks.fulfilOrder.mock.calls[0]![0] as { merch: { unitPriceCents: number }[] };
      expect(input.merch.every((l) => l.unitPriceCents > 0)).toBe(true);
    }
  });
});

describe('when Stripe cannot say which code was used (T594)', () => {
  it('records nothing and throws, so the webhook answers 5xx and Stripe retries', async () => {
    mocks.retrieve.mockRejectedValueOnce(new Error('stripe down'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(
      fulfilCheckoutSession({ session, ours, email: 'ada@example.com', origin: 'https://x.test' }),
    ).rejects.toThrow(/not recording a split/);
    spy.mockRestore();
    expect(mocks.fulfilOrder).not.toHaveBeenCalled();

    // Stripe's redelivery, with Stripe back: fulfilled once, with the right split.
    mocks.retrieve.mockResolvedValueOnce(promo({ kgcEvent: 'kgc-2027', kgcFreeItem: 'tshirt' }));
    await fulfilCheckoutSession({ session, ours, email: 'ada@example.com', origin: 'https://x.test' });
    expect(mocks.fulfilOrder).toHaveBeenCalledTimes(1);
    const input = mocks.fulfilOrder.mock.calls[0]![0] as { amountCents: number; merch: { unitPriceCents: number; quantity: number }[] };
    expect(input.amountCents - input.merch.reduce((n, l) => n + l.quantity * l.unitPriceCents, 0)).toBe(79900);
  });

  it('still fulfils when nothing hangs on it: no discount, or no merch', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const over of [
      { total_details: { amount_tax: 0, amount_discount: 0 } },
      { metadata: { source: 'kgc-web', tier: 'main-conference', name: 'Ada' } },
    ]) {
      mocks.fulfilOrder.mockClear();
      mocks.retrieve.mockRejectedValueOnce(new Error('stripe down'));
      await fulfilCheckoutSession({ session: { ...(session as object), ...over } as never, ours, email: 'ada@example.com', origin: 'https://x.test' });
      expect(mocks.fulfilOrder).toHaveBeenCalledTimes(1);
    }
    spy.mockRestore();
  });
});

describe('chargedMerch', () => {
  it('is a no-op without merch or without a merch code', () => {
    expect(chargedMerch([], { total_details: { amount_discount: 3500 } } as never, { merchPromoItem: 'tshirt' })).toEqual([]);
    const lines = [{ itemId: 'tshirt', name: 'T-shirt', quantity: 1, unitPriceCents: 3500 }];
    expect(chargedMerch(lines, { total_details: { amount_discount: 3500 } } as never, {})).toBe(lines);
  });
});
