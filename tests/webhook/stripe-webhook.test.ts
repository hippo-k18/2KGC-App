/**
 * The Stripe webhook decides which payments become tickets.
 *
 * Since 2026-10-03 the answer is "only the ones the website's tickets page
 * started". Before that, any paid Checkout session in the account was
 * fulfilled, and one without a ticket name fell back to Main Conference, which
 * is how a Payment Link made in the Stripe dashboard issued a full ticket on
 * 2026-10-01.
 *
 * The route is imported for real. What it calls to write Firestore, create
 * accounts and send email is mocked, so each test can say exactly which of
 * those happened.
 *
 * `/checkout/return`, the redirect that fulfils the same session a moment
 * before the webhook does, is held to the same rule.
 *
 * Run with: npm run test:webhook
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  fulfilOrder: vi.fn(),
  recordWarning: vi.fn(),
  recordError: vi.fn(),
  ensureRegistration: vi.fn(),
  seatsFromOrder: vi.fn(),
  markInvoiceOrderPaid: vi.fn(),
  cancelRegistrationByOrder: vi.fn(),
  provisionPurchaserAccount: vi.fn(),
  sendPurchaseConfirmation: vi.fn(),
  incrementSold: vi.fn(),
  countOrderSeatsOnce: vi.fn(async () => 0),
  noteIgnoredStripe: vi.fn(async () => undefined),
  tierFulfilment: vi.fn(),
  sessionsRetrieve: vi.fn(),
  fulfilPurchase: vi.fn(),
  sessionsList: vi.fn(),
  cartLines: vi.fn(),
  queueAndKickHubspot: vi.fn(),
  fulfilMerchSession: vi.fn(),
  settleMerchOrder: vi.fn(),
  overCapacity: vi.fn(async () => [] as { id: string; name: string; sold: number; total: number }[]),
  disputeAlreadyClosed: vi.fn(async () => null as string | null),
  disputeScope: vi.fn(async () => ({ orderId: '', registrationIds: [], otherOrderIds: [], entitlementPaths: [] })),
  snapshotScope: vi.fn(async () => ({ order: null, registrations: new Map(), otherOrders: new Map(), entitlements: new Map() })),
  recordDisputeHold: vi.fn(async () => undefined),
  restoreWonDispute: vi.fn(),
  restoreEntitlements: vi.fn(async () => 0),
  releaseMerchPromo: vi.fn(),
}));

vi.mock('@/lib/stripe', () => ({
  stripeEnabled: () => true,
  siteOrigin: () => 'https://www.knowledgegraph.tech',
  stripe: () => ({
    // The signature check is Stripe's; here the body is simply the event.
    webhooks: { constructEventAsync: async (raw: string) => JSON.parse(raw) },
    checkout: { sessions: { retrieve: mocks.sessionsRetrieve, list: mocks.sessionsList } },
  }),
}));
vi.mock('@/lib/fulfil-order', () => ({
  fulfilOrder: mocks.fulfilOrder,
  // The invoice path claims each seat's email the same way a card purchase does.
  claimConfirmation: async () => 1,
  sendClaimed: async (_claim: unknown, send: () => Promise<unknown>) => void (await send()),
  confirmationsOutstanding: async () => [],
}));
vi.mock('@/lib/errors', () => ({
  recordWarning: mocks.recordWarning,
  recordError: mocks.recordError,
}));
vi.mock('@/lib/registrations', () => ({
  ensureRegistration: mocks.ensureRegistration,
  seatsFromOrder: mocks.seatsFromOrder,
  markInvoiceOrderPaid: mocks.markInvoiceOrderPaid,
  cancelRegistrationByOrder: mocks.cancelRegistrationByOrder,
  invoiceOrderId: (id: string) => `ord_${id}`,
  fulfilPurchase: mocks.fulfilPurchase,
  orderIdFor: (id: string) => `ord_${id}`,
}));
vi.mock('@/lib/analytics', () => ({
  analyticsConfig: () => null,
  encodePurchase: vi.fn(),
  PURCHASE_COOKIE: 'kgc_purchase',
}));
vi.mock('@/lib/app-account', () => ({ provisionPurchaserAccount: mocks.provisionPurchaserAccount }));
vi.mock('@/lib/app-account-core', () => ({
  grantOrderEntitlements: vi.fn(),
  uidForEmail: vi.fn(),
  withdrawOrderEntitlements: vi.fn(),
}));
vi.mock('@/lib/catalogue', () => ({
  incrementSold: mocks.incrementSold,
  overCapacity: mocks.overCapacity,
  tierFulfilment: mocks.tierFulfilment,
}));
// A won dispute (T599). Mocked here for what the route does with each outcome;
// the module itself runs against the emulator in the last block of this file.
vi.mock('@/lib/dispute-hold', () => ({
  disputeAlreadyClosed: mocks.disputeAlreadyClosed,
  disputeScope: mocks.disputeScope,
  snapshotScope: mocks.snapshotScope,
  recordDisputeHold: mocks.recordDisputeHold,
  restoreWonDispute: mocks.restoreWonDispute,
  restoreEntitlements: mocks.restoreEntitlements,
}));
vi.mock('@/lib/email', () => ({
  sendPurchaseConfirmation: mocks.sendPurchaseConfirmation,
  sendRefundConfirmation: vi.fn(),
  sendTicketWithdrawn: vi.fn(),
}));
// Every order read finds nothing: the invoice has not been refunded.
vi.mock('@/lib/stripe-ignored', () => ({ noteIgnoredStripe: mocks.noteIgnoredStripe }));
vi.mock('@kgc/scripts/src/lib/order-claims', () => ({ countOrderSeatsOnce: mocks.countOrderSeatsOnce }));
vi.mock('@/lib/firestore', () => ({
  db: () => ({ collection: () => ({ doc: () => ({ get: async () => ({ exists: false, data: () => undefined }) }) }) }),
}));
vi.mock('@/lib/order-token', () => ({ mintOrderToken: () => 'token' }));
vi.mock('@/app/tickets/cart-order', () => ({ cartLines: mocks.cartLines }));
// Merch (T380): the merch-only fulfilment is its own module, tested in
// merch-fulfil.test.ts; here only which path a session takes. Item names are
// read from Firestore, so the lines decode with their ids as names.
vi.mock('@/lib/merch-fulfil', () => ({
  fulfilMerchSession: mocks.fulfilMerchSession,
  settleMerchOrder: mocks.settleMerchOrder,
}));
vi.mock('@/lib/merch', async () => {
  // The cart a session's `merchRef` points at (T387), as `merchCarts` holds it.
  const carts: Record<string, unknown[]> = { mc_test: [
      { itemId: 'socks', name: 'KGC socks', quantity: 2, unitPriceCents: 1500 },
      { itemId: 'tshirt', name: 'T-shirt', optionId: 'et-al', optionLabel: 'Et al.', size: 'L', quantity: 1, unitPriceCents: 3500 },
    ] };
  return { merchFromMetadata: async (md: Record<string, string> | null) => carts[md?.merchRef ?? ''] ?? [] };
});
// The hold on a free-item code (T594), tested against the emulator in tests/merch-promo-hold.
vi.mock('@/lib/merch-promo-hold', () => ({ releaseMerchPromo: mocks.releaseMerchPromo }));
// The HubSpot sync (T333). Never reached for real: no settings read, no network.
vi.mock('@kgc/scripts/src/lib/hubspot-sync', () => ({ queueAndKickHubspot: mocks.queueAndKickHubspot }));

import { POST } from '../../apps/web/src/app/api/stripe/webhook/route';
import { GET as checkoutReturn } from '../../apps/web/src/app/checkout/return/route';
import { NextRequest } from '../../apps/web/node_modules/next/server.js';
import { CHECKOUT_SOURCE, merchCheckout, ticketingInvoice, websiteCheckout } from '../../apps/web/src/lib/checkout-source';

process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';

function deliver(event: { id: string; type: string; data: { object: unknown } }) {
  const req = new Request('https://www.knowledgegraph.tech/api/stripe/webhook', {
    method: 'POST',
    headers: { 'stripe-signature': 't=1,v1=x', host: 'www.knowledgegraph.tech' },
    body: JSON.stringify(event),
  });
  return POST(req as never);
}

function session(metadata: Record<string, string>, over: Record<string, unknown> = {}) {
  return {
    id: 'cs_live_test',
    object: 'checkout.session',
    payment_status: 'paid',
    customer_details: { email: 'buyer@example.com', name: 'Ada Buyer' },
    customer_email: null,
    customer: 'cus_1',
    payment_intent: 'pi_1',
    payment_link: null,
    amount_total: 79900,
    amount_subtotal: 79900,
    currency: 'usd',
    total_details: { amount_tax: 0, amount_discount: 0 },
    metadata,
    ...over,
  };
}

const fulfilled = {
  registrationId: 'reg_1',
  created: true,
  account: 'created',
  seats: 1,
  seatsRegistered: 0,
  seatsCounted: 1,
  seatAccountsCreated: 0,
  seatAccountsFailed: 0,
  confirmationsOutstanding: [] as string[],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.fulfilOrder.mockResolvedValue(fulfilled);
  mocks.sessionsRetrieve.mockResolvedValue({ payment_intent: null, discounts: [] });
  mocks.provisionPurchaserAccount.mockResolvedValue({
    status: 'created',
    uid: 'uid_1',
    temporaryPassword: null,
  });
  mocks.ensureRegistration.mockImplementation(async (input: { email: string; name: string }) => ({
    registrationId: `reg_${input.email}`,
    email: input.email,
    name: input.name,
    created: true,
    claimCode: '123456',
  }));
  mocks.markInvoiceOrderPaid.mockResolvedValue('ord_in_1');
  mocks.tierFulfilment.mockResolvedValue({ onSale: true, remaining: undefined, entitlements: [] });
  mocks.fulfilPurchase.mockResolvedValue({ registrationId: 'reg_1' });
  mocks.cartLines.mockResolvedValue([]);
  mocks.queueAndKickHubspot.mockResolvedValue(undefined);
  mocks.fulfilMerchSession.mockResolvedValue({ orderId: 'ord_cs_live_test', registrationId: 'reg_holder', confirmationOutstanding: false });
  mocks.settleMerchOrder.mockResolvedValue({ status: 'refunded', newly: true });
});

describe('which Checkout sessions become tickets', () => {
  it('fulfils a session the tickets page created, with its own tier and name', async () => {
    const res = await deliver({
      id: 'evt_1',
      type: 'checkout.session.completed',
      data: {
        object: session({
          source: CHECKOUT_SOURCE,
          tier: 'workshops',
          ticketType: 'Workshops Day',
          name: 'Ada Buyer',
          seats: '1',
        }),
      },
    });

    expect(res.status).toBe(200);
    expect(mocks.fulfilOrder).toHaveBeenCalledTimes(1);
    expect(mocks.fulfilOrder.mock.calls[0][0]).toMatchObject({
      externalId: 'cs_live_test',
      email: 'buyer@example.com',
      tierId: 'workshops',
      ticketType: 'Workshops Day',
      channel: 'checkout',
    });
    expect(mocks.recordWarning).not.toHaveBeenCalled();
  });

  it('no longer fulfils a session without the source marker (T142)', async () => {
    // Accepted for a day after the marker went live on 2026-10-03; sessions
    // last 24 hours, and the shared account makes a bare tier meaningless.
    const res = await deliver({
      id: 'evt_2',
      type: 'checkout.session.completed',
      data: { object: session({ tier: 'main-conference', ticketType: 'Main Conference', name: 'Ada' }) },
    });

    expect(res.status).toBe(200);
    expect(mocks.fulfilOrder).not.toHaveBeenCalled();
    expect(mocks.noteIgnoredStripe).toHaveBeenCalledTimes(1);
  });

  it('fulfils a free website order ($0, no_payment_required)', async () => {
    await deliver({
      id: 'evt_3',
      type: 'checkout.session.completed',
      data: {
        object: session(
          { source: CHECKOUT_SOURCE, tier: 'main-conference', ticketType: 'Main Conference' },
          { payment_status: 'no_payment_required', amount_total: 0 },
        ),
      },
    });
    expect(mocks.fulfilOrder).toHaveBeenCalledTimes(1);
  });

  it('fulfils a website session when a delayed payment clears', async () => {
    await deliver({
      id: 'evt_4',
      type: 'checkout.session.async_payment_succeeded',
      data: {
        object: session({ source: CHECKOUT_SOURCE, tier: 'main-conference', ticketType: 'Main Conference' }),
      },
    });
    expect(mocks.fulfilOrder).toHaveBeenCalledTimes(1);
  });

  it('acknowledges a foreign session with no metadata and issues nothing', async () => {
    const res = await deliver({
      id: 'evt_5',
      type: 'checkout.session.completed',
      data: {
        object: session({}, { amount_total: 17500, payment_link: 'plink_1' }),
      },
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ received: true, skipped: 'not a website checkout session' });
    // No order, registration, account, directory entry or email: all of those
    // live behind fulfilOrder and the account and mail helpers.
    expect(mocks.fulfilOrder).not.toHaveBeenCalled();
    expect(mocks.ensureRegistration).not.toHaveBeenCalled();
    expect(mocks.provisionPurchaserAccount).not.toHaveBeenCalled();
    expect(mocks.sendPurchaseConfirmation).not.toHaveBeenCalled();
    expect(mocks.incrementSold).not.toHaveBeenCalled();
    // Noted quietly, not as a warning: the Stripe account takes non-ticket
    // money as a matter of course (T142). Enough is kept to find the payment.
    expect(mocks.recordWarning).not.toHaveBeenCalled();
    expect(mocks.noteIgnoredStripe).toHaveBeenCalledTimes(1);
    expect(mocks.noteIgnoredStripe.mock.calls[0][0]).toMatchObject({
      kind: 'payment',
      stripeId: 'cs_live_test',
      email: 'buyer@example.com',
      amountCents: 17500,
      description: 'plink_1',
    });
  });

  it('does not fulfil a session whose metadata carries only a name, or another source', async () => {
    for (const metadata of [
      { name: 'Someone' },
      { tier: 'main-conference' },
      { ticketType: 'Main Conference' },
      { source: 'payment-link', tier: 'main-conference', ticketType: 'Main Conference' },
    ]) {
      const res = await deliver({
        id: 'evt_6',
        type: 'checkout.session.completed',
        data: { object: session(metadata) },
      });
      expect(res.status).toBe(200);
    }
    expect(mocks.fulfilOrder).not.toHaveBeenCalled();
    expect(mocks.noteIgnoredStripe).toHaveBeenCalledTimes(4);
    expect(mocks.recordWarning).not.toHaveBeenCalled();
  });

  it('says nothing about a foreign session until it is actually paid', async () => {
    const res = await deliver({
      id: 'evt_7',
      type: 'checkout.session.completed',
      data: { object: session({}, { payment_status: 'unpaid' }) },
    });
    expect(await res.json()).toMatchObject({ received: true, pending: true });
    expect(mocks.recordWarning).not.toHaveBeenCalled();
    expect(mocks.fulfilOrder).not.toHaveBeenCalled();
  });
});

describe('invoice.paid is unchanged', () => {
  function invoice(over: Record<string, unknown> = {}) {
    return {
      id: 'in_1',
      object: 'invoice',
      total: 160000,
      currency: 'usd',
      total_taxes: [],
      hosted_invoice_url: 'https://invoice.stripe.com/i/x',
      invoice_pdf: null,
      // Raised by `raiseInvoice`, so it carries the ticketing marker (T142).
      metadata: { source: 'kgc-web', kgcKind: 'group-registration' },
      ...over,
    };
  }

  it('registers every seat on our own invoice order', async () => {
    mocks.seatsFromOrder.mockResolvedValue([
      { name: 'Ben', email: 'ben@example.com', ticketType: 'Main Conference', ticketTypeId: 'main-conference' },
      { name: 'Cara', email: 'cara@example.com', ticketType: 'Main Conference', ticketTypeId: 'main-conference' },
    ]);

    const res = await deliver({ id: 'evt_8', type: 'invoice.paid', data: { object: invoice() } });

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ registered: 2, orderId: 'ord_in_1' });
    expect(mocks.ensureRegistration).toHaveBeenCalledTimes(2);
    // Counted once for the order, shared with the dashboard's mark-paid (T139, N2).
    expect(mocks.countOrderSeatsOnce).toHaveBeenCalledTimes(1);
    expect(mocks.countOrderSeatsOnce.mock.calls[0].slice(1)).toEqual(['ord_in_1', ['main-conference', 'main-conference']]);
    expect(mocks.sendPurchaseConfirmation).toHaveBeenCalledTimes(2);
    expect(mocks.markInvoiceOrderPaid).toHaveBeenCalledTimes(1);
  });

  it('registers seats recovered from our invoice metadata when there is no order record', async () => {
    mocks.seatsFromOrder.mockResolvedValue([]);
    const attendees = JSON.stringify([{ n: 'Dee', e: 'dee@example.com', t: 'Main Conference' }]);

    const res = await deliver({
      id: 'evt_9',
      type: 'invoice.paid',
      data: { object: invoice({ metadata: { kgcKind: 'group-registration', attendees } }) },
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ registered: 1 });
    expect(mocks.ensureRegistration.mock.calls[0][0]).toMatchObject({
      email: 'dee@example.com',
      ticketType: 'Main Conference',
    });
    // ticketTypeId '' from metadata: no catalogue entry, so no counter to move.
    expect(mocks.incrementSold).not.toHaveBeenCalled();
    expect(mocks.markInvoiceOrderPaid).toHaveBeenCalledTimes(1);
  });
});

describe('websiteCheckout', () => {
  it('trims and returns the tier and ticket name', () => {
    expect(websiteCheckout({ source: 'kgc-web', tier: ' vip ', ticketType: ' VIP ' })).toEqual({
      tierId: 'vip',
      ticketType: 'VIP',
    });
  });

  it('refuses null, empty and blank metadata', () => {
    expect(websiteCheckout(null)).toBeNull();
    expect(websiteCheckout(undefined)).toBeNull();
    expect(websiteCheckout({})).toBeNull();
    expect(websiteCheckout({ source: 'kgc-web', tier: ' ', ticketType: 'X' })).toBeNull();
  });

  it('requires the marker: a tier and ticket name alone are not a ticket (T142)', () => {
    expect(websiteCheckout({ tier: 'vip', ticketType: 'VIP' })).toBeNull();
    expect(websiteCheckout({ source: 'sponsor-portal', tier: 'vip', ticketType: 'VIP' })).toBeNull();
  });
});

describe('ticketingInvoice (T142)', () => {
  it('accepts our marker and the older kgcKind, and nothing else', () => {
    expect(ticketingInvoice({ source: 'kgc-web' })).toBe(true);
    expect(ticketingInvoice({ kgcKind: 'group-registration' })).toBe(true);
    expect(ticketingInvoice({ attendees: '[{"n":"A","e":"a@example.com","t":"VIP"}]' })).toBe(false);
    expect(ticketingInvoice({})).toBe(false);
    expect(ticketingInvoice(null)).toBe(false);
  });
});

describe('/checkout/return applies the same rule', () => {
  function visit(sessionId: string) {
    return checkoutReturn(
      new NextRequest(`https://www.knowledgegraph.tech/checkout/return?session_id=${sessionId}`, {
        headers: { host: 'www.knowledgegraph.tech', 'x-forwarded-proto': 'https' },
      }),
    );
  }

  it('fulfils a website session the same way the webhook does, with its tier', async () => {
    mocks.sessionsRetrieve.mockResolvedValue(
      session({ source: CHECKOUT_SOURCE, tier: 'vip', ticketType: 'All Access (VIP)', name: 'Ada' }),
    );
    mocks.fulfilOrder.mockResolvedValue({ registrationId: 'reg_1' });
    const res = await visit('cs_live_test');

    expect(res.headers.get('location')).toContain('/order/token');
    // The full fulfilment, not the one-seat `fulfilPurchase` it used to run,
    // which erased a group purchase's seat list before the webhook read it.
    expect(mocks.fulfilPurchase).not.toHaveBeenCalled();
    expect(mocks.fulfilOrder).toHaveBeenCalledTimes(1);
    expect(mocks.fulfilOrder.mock.calls[0][0]).toMatchObject({
      externalId: 'cs_live_test',
      tierId: 'vip',
      ticketType: 'All Access (VIP)',
      channel: 'checkout',
    });
  });

  it('will not mint a ticket from the id of a paid session the website did not start', async () => {
    mocks.sessionsRetrieve.mockResolvedValue(session({}, { payment_link: 'plink_1' }));
    const res = await visit('cs_live_foreign');

    expect(res.headers.get('location')).toBe('https://www.knowledgegraph.tech/tickets/checkout');
    expect(mocks.fulfilPurchase).not.toHaveBeenCalled();
    expect(mocks.fulfilOrder).not.toHaveBeenCalled();
  });
});

describe('a confirmation that has not gone out', () => {
  it('answers 503 so Stripe delivers the event again', async () => {
    mocks.fulfilOrder.mockResolvedValue({ ...fulfilled, confirmationsOutstanding: ['reg_2'] });
    const res = await deliver({
      id: 'evt_unsent',
      type: 'checkout.session.completed',
      data: {
        object: session({ source: CHECKOUT_SOURCE, tier: 'virtual', ticketType: 'Virtual', name: 'Ada Buyer' }),
      },
    });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ confirmationsOutstanding: ['reg_2'] });
  });
});


/**
 * The HubSpot contact sync (T333). A paid checkout queues from inside
 * `fulfilOrder`, which is mocked here; `fulfil-order-hubspot.test.ts` runs it
 * for real. These cover the triggers in the route itself.
 */
describe('the HubSpot sync triggers (T333)', () => {
  const refundOutcome = {
    registrationId: 'reg_buyer',
    orderId: 'ord_cs_live_test',
    email: 'buyer@example.com',
    name: 'Ada Buyer',
    ticketType: 'Main Conference',
    refundedCents: 79900,
    currency: 'usd',
    fullyRefunded: true,
    newlyRefunded: true,
    lines: [{ ticketTypeId: 'main-conference', quantity: 1 }],
  };

  function charge(over: Record<string, unknown> = {}) {
    return {
      id: 'ch_1',
      object: 'charge',
      payment_intent: 'pi_1',
      amount_refunded: 79900,
      currency: 'usd',
      billing_details: { email: 'buyer@example.com', name: 'Ada Buyer' },
      ...over,
    };
  }

  beforeEach(() => {
    mocks.sessionsList.mockResolvedValue({
      data: [{ id: 'cs_live_test', metadata: { source: CHECKOUT_SOURCE, tier: 'main-conference', ticketType: 'Main Conference' } }],
    });
    mocks.cancelRegistrationByOrder.mockResolvedValue(refundOutcome);
  });

  it("charge.refunded queues the cancelled ticket with trigger 'refund'", async () => {
    const res = await deliver({ id: 'evt_refund', type: 'charge.refunded', data: { object: charge() } });

    expect(res.status).toBe(200);
    expect(mocks.queueAndKickHubspot).toHaveBeenCalledTimes(1);
    const [, ids, trigger] = mocks.queueAndKickHubspot.mock.calls[0]!;
    expect(ids).toEqual(['reg_buyer']);
    expect(trigger).toBe('refund');
    // After the ticket was cancelled.
    expect(mocks.cancelRegistrationByOrder.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.queueAndKickHubspot.mock.invocationCallOrder[0]!,
    );
  });

  it('charge.refunded still answers 200, unchanged, when the HubSpot module throws', async () => {
    mocks.queueAndKickHubspot.mockRejectedValue(new Error('hubspot down'));
    const res = await deliver({ id: 'evt_refund', type: 'charge.refunded', data: { object: charge() } });

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ received: true, fullyRefunded: true, newlyRefunded: true });
    expect(mocks.incrementSold).toHaveBeenCalledWith('main-conference', -1);
    expect(mocks.recordError).toHaveBeenCalledWith('hubspot.trigger', expect.any(Error));
  });

  it('a refund that is not ticketing queues nothing', async () => {
    mocks.sessionsList.mockResolvedValue({ data: [{ id: 'cs_other', metadata: {} }] });
    const res = await deliver({ id: 'evt_refund', type: 'charge.refunded', data: { object: charge() } });
    expect(res.status).toBe(200);
    expect(mocks.queueAndKickHubspot).not.toHaveBeenCalled();
  });

  it("a chargeback that withdraws the tickets queues them with 'refund'", async () => {
    const res = await deliver({
      id: 'evt_dispute',
      type: 'charge.dispute.created',
      data: { object: { id: 'dp_1', payment_intent: 'pi_1', amount: 79900, currency: 'usd', reason: 'fraudulent' } },
    });
    expect(res.status).toBe(200);
    expect(mocks.queueAndKickHubspot).toHaveBeenCalledTimes(1);
    expect(mocks.queueAndKickHubspot.mock.calls[0]!.slice(1, 3)).toEqual([['reg_buyer'], 'refund']);
  });

  it("invoice.paid queues every seat with 'order', after the order is marked paid", async () => {
    mocks.seatsFromOrder.mockResolvedValue([
      { name: 'Ben', email: 'ben@example.com', ticketType: 'Main Conference', ticketTypeId: 'main-conference' },
      { name: 'Cara', email: 'cara@example.com', ticketType: 'Main Conference', ticketTypeId: 'main-conference' },
    ]);
    const res = await deliver({
      id: 'evt_inv',
      type: 'invoice.paid',
      data: {
        object: {
          id: 'in_1',
          object: 'invoice',
          total: 160000,
          currency: 'usd',
          total_taxes: [],
          metadata: { source: 'kgc-web', kgcKind: 'group-registration' },
        },
      },
    });
    expect(res.status).toBe(200);
    expect(mocks.queueAndKickHubspot).toHaveBeenCalledTimes(1);
    expect(mocks.queueAndKickHubspot.mock.calls[0]!.slice(1, 3)).toEqual([
      ['reg_ben@example.com', 'reg_cara@example.com'],
      'order',
    ]);
    expect(mocks.markInvoiceOrderPaid.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.queueAndKickHubspot.mock.invocationCallOrder[0]!,
    );
  });

  it('invoice.paid still answers 200 when the HubSpot module throws', async () => {
    mocks.queueAndKickHubspot.mockImplementation(() => {
      throw new Error('hubspot exploded');
    });
    mocks.seatsFromOrder.mockResolvedValue([
      { name: 'Ben', email: 'ben@example.com', ticketType: 'Main Conference', ticketTypeId: 'main-conference' },
    ]);
    const res = await deliver({
      id: 'evt_inv',
      type: 'invoice.paid',
      data: { object: { id: 'in_1', object: 'invoice', total: 80000, currency: 'usd', total_taxes: [], metadata: { source: 'kgc-web' } } },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ registered: 1, orderId: 'ord_in_1' });
  });
});


/**
 * Merch (T380). A merch-only payment from `/tickets/merch` must never become
 * a ticket, and merch on a ticket purchase rides along without changing what
 * the ticket path does. Refunds keep the shared-account rule: only our marked
 * objects are acted on.
 */
describe('merch (T380)', () => {
  const merchMeta = {
    source: CHECKOUT_SOURCE,
    kind: 'merch',
    holder: 'reg_holder',
    name: 'Ada Holder',
    merchRef: 'mc_test',
    merchCents: '6500',
  };

  it('reads a merch-only session as merch and never as a ticket', () => {
    expect(merchCheckout(merchMeta)).toEqual({ holderRegistrationId: 'reg_holder' });
    expect(websiteCheckout(merchMeta)).toBeNull();
    // Without our marker, or without a holder, it is nobody's merch.
    expect(merchCheckout({ ...merchMeta, source: 'payment-link' })).toBeNull();
    expect(merchCheckout({ ...merchMeta, holder: '' })).toBeNull();
    // A session that names a tier is not merch-only, whatever `kind` says.
    expect(merchCheckout({ ...merchMeta, tier: 'main-conference' })).toBeNull();
  });

  it('fulfils a merch-only session as merch: no ticket, no account, no seat', async () => {
    const res = await deliver({
      id: 'evt_merch',
      type: 'checkout.session.completed',
      data: { object: session(merchMeta, { amount_total: 6500, amount_subtotal: 6500 }) },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ received: true, merchOnly: true, orderId: 'ord_cs_live_test' });
    expect(mocks.fulfilMerchSession).toHaveBeenCalledTimes(1);
    expect(mocks.fulfilMerchSession.mock.calls[0][0]).toMatchObject({ holderRegistrationId: 'reg_holder', email: 'buyer@example.com' });
    expect(mocks.fulfilOrder).not.toHaveBeenCalled();
    expect(mocks.fulfilPurchase).not.toHaveBeenCalled();
    expect(mocks.ensureRegistration).not.toHaveBeenCalled();
    expect(mocks.provisionPurchaserAccount).not.toHaveBeenCalled();
    expect(mocks.incrementSold).not.toHaveBeenCalled();
    expect(mocks.noteIgnoredStripe).not.toHaveBeenCalled();
  });

  it('asks Stripe to come back while the merch receipt is still unsent', async () => {
    mocks.fulfilMerchSession.mockResolvedValue({ orderId: 'ord_cs_live_test', registrationId: 'reg_holder', confirmationOutstanding: true });
    const res = await deliver({ id: 'evt_merch', type: 'checkout.session.completed', data: { object: session(merchMeta) } });
    expect(res.status).toBe(503);
    expect(mocks.fulfilOrder).not.toHaveBeenCalled();
  });

  it('a session that only looks like merch (no marker) is ignored, not fulfilled', async () => {
    const res = await deliver({
      id: 'evt_fake',
      type: 'checkout.session.completed',
      data: { object: session({ ...merchMeta, source: 'payment-link' }) },
    });
    expect(res.status).toBe(200);
    expect(mocks.fulfilMerchSession).not.toHaveBeenCalled();
    expect(mocks.fulfilOrder).not.toHaveBeenCalled();
    expect(mocks.noteIgnoredStripe).toHaveBeenCalledTimes(1);
  });

  it('carries merch on a ticket purchase into fulfilment, and the ticket path is unchanged', async () => {
    const res = await deliver({
      id: 'evt_ticket_merch',
      type: 'checkout.session.completed',
      data: {
        object: session(
          { source: CHECKOUT_SOURCE, tier: 'main-conference', ticketType: 'Main Conference', name: 'Ada Buyer', seats: '1', merchRef: merchMeta.merchRef, merchCents: '6500' },
          { amount_total: 86400, amount_subtotal: 86400 },
        ),
      },
    });
    expect(res.status).toBe(200);
    expect(mocks.fulfilMerchSession).not.toHaveBeenCalled();
    expect(mocks.fulfilOrder).toHaveBeenCalledTimes(1);
    expect(mocks.fulfilOrder.mock.calls[0][0]).toMatchObject({
      tierId: 'main-conference',
      amountCents: 86400,
      merch: [
        { itemId: 'socks', quantity: 2, unitPriceCents: 1500 },
        { itemId: 'tshirt', optionId: 'et-al', size: 'L', quantity: 1, unitPriceCents: 3500 },
      ],
    });
  });

  it('an expired merch-only session closes nothing', async () => {
    const res = await deliver({ id: 'evt_exp', type: 'checkout.session.expired', data: { object: session(merchMeta, { payment_status: 'unpaid' }) } });
    expect(res.status).toBe(200);
    expect(mocks.cancelRegistrationByOrder).not.toHaveBeenCalled();
    // No code on it: no hold to let go.
    expect(mocks.releaseMerchPromo).not.toHaveBeenCalled();
  });

  it('an expired merch session with a free-item code lets go of the hold it names, and a replay frees nothing (T594)', async () => {
    const withCode = session({ ...merchMeta, promoCode: 'ALUMNI', promoItem: 'tshirt' }, { id: 'cs_held', payment_status: 'unpaid' });
    mocks.releaseMerchPromo.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const first = await deliver({ id: 'evt_exp1', type: 'checkout.session.expired', data: { object: withCode } });
    expect(await first.json()).toMatchObject({ received: true, promoHoldReleased: true });
    const replay = await deliver({ id: 'evt_exp1', type: 'checkout.session.expired', data: { object: withCode } });
    expect(replay.status).toBe(200);
    expect(await replay.json()).not.toHaveProperty('promoHoldReleased');
    // By session id, never by holder alone, so a newer session's hold is safe.
    expect(mocks.releaseMerchPromo).toHaveBeenCalledWith({ registrationId: 'reg_holder', code: 'ALUMNI', sessionId: 'cs_held' });
    expect(mocks.releaseMerchPromo).toHaveBeenCalledTimes(2);
  });

  it('a failed payment on a held merch session keeps the hold (only expiry releases it)', async () => {
    const withCode = session({ ...merchMeta, promoCode: 'ALUMNI', promoItem: 'tshirt' }, { payment_status: 'unpaid' });
    const res = await deliver({ id: 'evt_f', type: 'checkout.session.async_payment_failed', data: { object: withCode } });
    expect(res.status).toBe(200);
    expect(mocks.releaseMerchPromo).not.toHaveBeenCalled();
  });

  it('a discounted ticket session with merch is not fulfilled when Stripe cannot say which code it was (T594)', async () => {
    const meta = { source: CHECKOUT_SOURCE, tier: 'main-conference', ticketType: 'Main Conference', name: 'Ada Buyer', seats: '1', merchRef: merchMeta.merchRef, merchCents: '6500' };
    const s = session(meta, { amount_total: 83000, total_details: { amount_tax: 0, amount_discount: 3500 } });
    mocks.sessionsRetrieve.mockRejectedValueOnce(new Error('stripe down'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    // An error out of the route is a 500, and Stripe redelivers.
    await expect(deliver({ id: 'evt_d', type: 'checkout.session.completed', data: { object: s } })).rejects.toThrow(/not recording a split/);
    expect(mocks.fulfilOrder).not.toHaveBeenCalled();
    // The redelivery, with Stripe back, fulfils once.
    mocks.sessionsRetrieve.mockResolvedValueOnce({ payment_intent: null, discounts: [{ promotion_code: { code: 'ALUMNI', metadata: { kgcEvent: 'kgc-2027', kgcFreeItem: 'tshirt' } } }] });
    const res = await deliver({ id: 'evt_d', type: 'checkout.session.completed', data: { object: s } });
    spy.mockRestore();
    expect(res.status).toBe(200);
    expect(mocks.fulfilOrder).toHaveBeenCalledTimes(1);
    const input = mocks.fulfilOrder.mock.calls[0]![0] as { merch: { unitPriceCents: number; quantity: number; promotionCode?: string }[] };
    expect(input.merch.find((l) => l.promotionCode === 'ALUMNI')).toMatchObject({ unitPriceCents: 0, quantity: 1 });
  });

  it('/checkout/return sends the buyer to "ticket follows by email" in that case, and records the error', async () => {
    const meta = { source: CHECKOUT_SOURCE, tier: 'main-conference', ticketType: 'Main Conference', name: 'Ada Buyer', seats: '1', merchRef: merchMeta.merchRef, merchCents: '6500' };
    const s = session(meta, { total_details: { amount_tax: 0, amount_discount: 3500 } });
    mocks.sessionsRetrieve.mockResolvedValueOnce(s).mockRejectedValueOnce(new Error('stripe down'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await checkoutReturn(
      new NextRequest('https://www.knowledgegraph.tech/checkout/return?session_id=cs_live_test', {
        headers: { host: 'www.knowledgegraph.tech', 'x-forwarded-proto': 'https' },
      }),
    );
    spy.mockRestore();
    expect(res.headers.get('location')).toBe('https://www.knowledgegraph.tech/checkout/received');
    expect(mocks.fulfilOrder).not.toHaveBeenCalled();
    expect(mocks.recordError).toHaveBeenCalledWith('checkout.return', expect.any(Error), { path: 'stripe', id: 'cs_live_test' });
  });

  function charge(amount: number) {
    return { id: 'ch_m', object: 'charge', payment_intent: 'pi_m', amount_refunded: amount, currency: 'usd', billing_details: {} };
  }

  it('a refund of a merch-only order records it on the order and leaves the ticket alone', async () => {
    mocks.sessionsList.mockResolvedValue({ data: [{ id: 'cs_merch', metadata: merchMeta }] });
    const res = await deliver({ id: 'evt_mr', type: 'charge.refunded', data: { object: charge(6500) } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ merchOnly: true, status: 'refunded' });
    expect(mocks.settleMerchOrder).toHaveBeenCalledWith({ orderId: 'ord_cs_merch', reason: 'refunded', refundedCents: 6500 });
    expect(mocks.cancelRegistrationByOrder).not.toHaveBeenCalled();
    expect(mocks.incrementSold).not.toHaveBeenCalled();
    expect(mocks.noteIgnoredStripe).not.toHaveBeenCalled();
  });

  it('a chargeback on a merch-only order withdraws no ticket', async () => {
    mocks.sessionsList.mockResolvedValue({ data: [{ id: 'cs_merch', metadata: merchMeta }] });
    mocks.settleMerchOrder.mockResolvedValue({ status: 'cancelled', newly: true });
    const res = await deliver({
      id: 'evt_md',
      type: 'charge.dispute.created',
      data: { object: { id: 'dp_m', payment_intent: 'pi_m', amount: 6500, currency: 'usd', reason: 'fraudulent' } },
    });
    expect(res.status).toBe(200);
    expect(mocks.settleMerchOrder).toHaveBeenCalledWith({ orderId: 'ord_cs_merch', reason: 'disputed' });
    expect(mocks.cancelRegistrationByOrder).not.toHaveBeenCalled();
    expect(mocks.recordWarning).toHaveBeenCalledWith('dispute.opened', expect.objectContaining({ ticketsWithdrawn: 0 }), expect.anything());
  });

  it('a refund of a ticket order with merch still goes through the ticket refund path', async () => {
    mocks.sessionsList.mockResolvedValue({
      data: [{ id: 'cs_t', metadata: { source: CHECKOUT_SOURCE, tier: 'main-conference', ticketType: 'Main Conference', merchRef: merchMeta.merchRef } }],
    });
    mocks.cancelRegistrationByOrder.mockResolvedValue({
      registrationId: 'reg_buyer',
      orderId: 'ord_cs_t',
      email: 'buyer@example.com',
      refundedCents: 86400,
      currency: 'usd',
      fullyRefunded: true,
      newlyRefunded: true,
      lines: [{ ticketTypeId: 'main-conference', quantity: 1 }],
    });
    const res = await deliver({ id: 'evt_tr', type: 'charge.refunded', data: { object: charge(86400) } });
    expect(res.status).toBe(200);
    expect(mocks.settleMerchOrder).not.toHaveBeenCalled();
    expect(mocks.cancelRegistrationByOrder).toHaveBeenCalledWith({ externalId: 'cs_t', reason: 'refunded', refundedCents: 86400 });
    // Seats come back from `items`; merch is never a seat.
    expect(mocks.incrementSold).toHaveBeenCalledWith('main-conference', -1);
    expect(mocks.incrementSold).toHaveBeenCalledTimes(1);
  });

  it('/checkout/return sends a merch buyer back to their ticket page and issues nothing', async () => {
    mocks.sessionsRetrieve.mockResolvedValue(session(merchMeta));
    const res = await checkoutReturn(
      new NextRequest('https://www.knowledgegraph.tech/checkout/return?session_id=cs_merch', {
        headers: { host: 'www.knowledgegraph.tech', 'x-forwarded-proto': 'https' },
      }),
    );
    expect(res.headers.get('location')).toBe('https://www.knowledgegraph.tech/order/token?merch=1');
    expect(mocks.fulfilMerchSession).toHaveBeenCalledTimes(1);
    expect(mocks.fulfilOrder).not.toHaveBeenCalled();
    expect(mocks.fulfilPurchase).not.toHaveBeenCalled();
  });
});

/**
 * A won Stripe dispute gives the tickets back (T599 #4): what the route does
 * with each answer from `restoreWonDispute`, and the guards around it.
 */
describe('a won dispute (T599)', () => {
  const marked = { data: [{ id: 'cs_live_test', metadata: { source: CHECKOUT_SOURCE, tier: 'main-conference', ticketType: 'Main Conference' } }] };
  const disputeObj = (status?: string) => ({
    id: 'dp_1',
    payment_intent: 'pi_1',
    amount: 79900,
    currency: 'usd',
    reason: 'fraudulent',
    ...(status ? { status } : {}),
  });
  const closed = (status: string) =>
    deliver({ id: 'evt_dc', type: 'charge.dispute.closed', data: { object: disputeObj(status) } });
  const restored = {
    outcome: 'restored',
    registrationIds: ['reg_buyer'],
    seatsReturned: [{ ticketTypeId: 'main-conference', quantity: 1 }],
    seatsUncounted: [],
    appAccessEnded: ['buyer@example.com'],
    entitlements: [],
    unrecorded: [],
  };

  beforeEach(() => {
    mocks.sessionsList.mockResolvedValue(marked);
    mocks.restoreWonDispute.mockResolvedValue(restored);
  });

  it('restores the order and tickets and logs it; the seat is counted inside the restore, not after', async () => {
    const res = await closed('won');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ restore: 'restored', ticketsRestored: ['reg_buyer'] });
    expect(mocks.restoreWonDispute).toHaveBeenCalledWith(expect.anything(), { disputeId: 'dp_1', orderId: 'ord_cs_live_test' });
    expect(mocks.incrementSold).not.toHaveBeenCalled();
    expect(mocks.provisionPurchaserAccount).toHaveBeenCalledWith(expect.objectContaining({ email: 'buyer@example.com' }));
    expect(mocks.recordWarning).toHaveBeenCalledWith('dispute.won', expect.objectContaining({ ticketsRestored: 1 }), {
      path: 'orders',
      id: 'ord_cs_live_test',
    });
    expect(mocks.sendPurchaseConfirmation).not.toHaveBeenCalled();
  });

  it('flags a tier the restore pushed over its cap, and still restores', async () => {
    mocks.overCapacity.mockResolvedValueOnce([{ id: 'main-conference', name: 'Main Conference', sold: 101, total: 100 }]);
    await closed('won');
    expect(mocks.recordWarning).toHaveBeenCalledWith(
      'dispute.won',
      expect.objectContaining({ oversold: ['Main Conference: 101 sold of 100'] }),
      expect.anything(),
    );
  });

  it('a replayed win changes nothing', async () => {
    mocks.restoreWonDispute.mockResolvedValue({ outcome: 'already', state: 'restored' });
    const res = await closed('won');
    expect(await res.json()).toMatchObject({ restore: 'already' });
    expect(mocks.incrementSold).not.toHaveBeenCalled();
    expect(mocks.provisionPurchaserAccount).not.toHaveBeenCalled();
    expect(mocks.recordWarning).not.toHaveBeenCalled();
  });

  it('a win blocked by a later change restores nothing and asks a person', async () => {
    mocks.restoreWonDispute.mockResolvedValue({ outcome: 'blocked', because: ['the order is now refunded'] });
    await closed('won');
    expect(mocks.incrementSold).not.toHaveBeenCalled();
    expect(mocks.recordWarning).toHaveBeenCalledWith(
      'dispute.won',
      expect.objectContaining({ changedSince: ['the order is now refunded'] }),
      expect.anything(),
    );
  });

  it('a lost dispute leaves the tickets withdrawn', async () => {
    const res = await closed('lost');
    expect(await res.json()).toMatchObject({ noted: 'dispute lost' });
    expect(mocks.restoreWonDispute).not.toHaveBeenCalled();
    expect(mocks.incrementSold).not.toHaveBeenCalled();
  });

  it('a won dispute on a payment that is not ticketing is ignored', async () => {
    mocks.sessionsList.mockResolvedValue({ data: [{ id: 'cs_other', metadata: {} }] });
    const res = await closed('won');
    expect(await res.json()).toMatchObject({ ignored: 'not a ticketing payment' });
    expect(mocks.restoreWonDispute).not.toHaveBeenCalled();
  });

  it('an unmarked dispute opening records no hold and withdraws nothing', async () => {
    mocks.sessionsList.mockResolvedValue({ data: [{ id: 'cs_other', metadata: {} }] });
    await deliver({ id: 'evt_do', type: 'charge.dispute.created', data: { object: disputeObj() } });
    expect(mocks.cancelRegistrationByOrder).not.toHaveBeenCalled();
    expect(mocks.disputeScope).not.toHaveBeenCalled();
    expect(mocks.recordDisputeHold).not.toHaveBeenCalled();
    expect(mocks.noteIgnoredStripe).toHaveBeenCalledTimes(1);
  });

  it('the opening that withdraws the tickets records what it changed', async () => {
    mocks.cancelRegistrationByOrder.mockResolvedValue({
      registrationId: 'reg_buyer',
      orderId: 'ord_cs_live_test',
      email: 'buyer@example.com',
      refundedCents: 79900,
      currency: 'usd',
      fullyRefunded: true,
      newlyRefunded: true,
      lines: [{ ticketTypeId: 'main-conference', quantity: 1 }],
    });
    await deliver({ id: 'evt_do', type: 'charge.dispute.created', data: { object: disputeObj() } });
    expect(mocks.incrementSold).toHaveBeenCalledWith('main-conference', -1);
    expect(mocks.recordDisputeHold).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        disputeId: 'dp_1',
        orderId: 'ord_cs_live_test',
        seatsReturned: [{ ticketTypeId: 'main-conference', quantity: 1 }],
        cancelled: ['reg_buyer'],
      }),
    );
    // Read before the cancel, again after.
    expect(mocks.snapshotScope.mock.invocationCallOrder[0]).toBeLessThan(mocks.cancelRegistrationByOrder.mock.invocationCallOrder[0]!);
    expect(mocks.snapshotScope).toHaveBeenCalledTimes(2);
  });

  it('a replay of the opening does not record again', async () => {
    mocks.cancelRegistrationByOrder.mockResolvedValue({
      registrationId: null,
      orderId: 'ord_cs_live_test',
      email: 'buyer@example.com',
      refundedCents: 79900,
      currency: 'usd',
      fullyRefunded: true,
      newlyRefunded: false,
      lines: [{ ticketTypeId: 'main-conference', quantity: 1 }],
    });
    await deliver({ id: 'evt_do', type: 'charge.dispute.created', data: { object: disputeObj() } });
    expect(mocks.recordDisputeHold).not.toHaveBeenCalled();
    expect(mocks.incrementSold).not.toHaveBeenCalled();
  });

  it('an opening that arrives after the win withdraws nothing', async () => {
    mocks.disputeAlreadyClosed.mockResolvedValueOnce('restored');
    const res = await deliver({ id: 'evt_do', type: 'charge.dispute.created', data: { object: disputeObj() } });
    expect(await res.json()).toMatchObject({ skipped: 'dispute restored' });
    expect(mocks.cancelRegistrationByOrder).not.toHaveBeenCalled();
    expect(mocks.incrementSold).not.toHaveBeenCalled();
  });
});

/**
 * `dispute-hold.ts` itself, against the Firestore emulator: the documents a
 * dispute changed come back exactly, once, and never over a later change.
 * Skipped without `FIRESTORE_EMULATOR_HOST`, so `npm run test:webhook` still
 * runs without one. The store comes from `apps/web`'s own firebase-admin, the
 * copy the module's `FieldValue` belongs to.
 */
describe.skipIf(!process.env.FIRESTORE_EMULATOR_HOST)('dispute holds on the emulator (T599)', async () => {
  type Store = import('firebase-admin/firestore').Firestore;
  const real = await vi.importActual<typeof import('../../apps/web/src/lib/dispute-hold')>('@/lib/dispute-hold');
  const { COLLECTIONS, EVENT_ID } = await import('@kgc/shared');
  const { releaseAdmission } = await import('../../scripts/src/lib/fulfilment');
  const adminApp = (await import('../../apps/web/node_modules/firebase-admin/lib/app/index.js')) as typeof import('firebase-admin/app');
  const adminFs = (await import('../../apps/web/node_modules/firebase-admin/lib/firestore/index.js')) as typeof import('firebase-admin/firestore');

  let store: Store;
  const purchasedAt = new Date('2026-11-01T10:00:00Z');
  let n = 0;
  let ids: { oid: string; rid: string; uid: string; dp: string; oid2: string };

  const order = (id: string) => store.collection(COLLECTIONS.orders).doc(id);
  const reg = (id: string) => store.collection(COLLECTIONS.registrations).doc(id);
  const ent = (uid: string) => store.collection(COLLECTIONS.users).doc(uid).collection('entitlements').doc('video');

  beforeAll(() => {
    const app = adminApp.getApps().find((a) => a.name === 't599-dispute') ?? adminApp.initializeApp({ projectId: 'demo-kgc-t599' }, 't599-dispute');
    store = adminFs.getFirestore(app);
  });

  beforeEach(async () => {
    n += 1;
    ids = { oid: `ord_dp_${n}`, rid: `reg_dp_${n}`, uid: `reg_dp_${n}`, dp: `dp_test_${n}_${Date.now()}`, oid2: `ord_dp2_${n}` };
    await order(ids.oid).set({
      eventId: EVENT_ID,
      externalId: `cs_${n}`,
      provider: 'stripe',
      email: `buyer${n}@example.com`,
      status: 'paid',
      totalCents: 79900,
      refundedCents: 0,
      currency: 'usd',
      purchasedAt,
      registrationIds: [ids.rid],
      items: [{ ticketTypeId: 'main-conference', ticketTypeName: 'Main Conference', quantity: 1 }],
    });
    await reg(ids.rid).set({
      eventId: EVENT_ID,
      email: `buyer${n}@example.com`,
      name: 'Ada',
      status: 'active',
      ticketType: 'Main Conference',
      orderId: ids.oid,
      seat: 0,
    });
    // The real uid is sha256 of the address; the snapshot finds it the same way.
    const { registrationId } = await import('../../scripts/src/lib/ids');
    ids.uid = registrationId(`buyer${n}@example.com`);
    await ent(ids.uid).set({ eventId: EVENT_ID, kind: 'video', source: 'order', grantedAt: purchasedAt, orders: [ids.oid] });
  });

  /** What `dispute.created` does to this order, recorded as the route records it. */
  async function openDispute(mutate?: () => Promise<void>) {
    const scope = await real.disputeScope(store, ids.oid);
    const before = await real.snapshotScope(store, scope);
    await order(ids.oid).update({ status: 'cancelled', disputedAt: adminFs.Timestamp.now() });
    if (mutate) await mutate();
    else await reg(ids.rid).update({ status: 'cancelled' });
    await ent(ids.uid).delete();
    await real.recordDisputeHold(store, {
      disputeId: ids.dp,
      orderId: ids.oid,
      before,
      after: await real.snapshotScope(store, scope),
      seatsReturned: [{ ticketTypeId: 'main-conference', quantity: 1 }],
      appAccessEnded: [`buyer${n}@example.com`],
      cancelled: mutate ? [] : [ids.rid],
    });
  }

  it('a win puts the order, the ticket and the grant back as they were', async () => {
    await openDispute();
    const r = await real.restoreWonDispute(store, { disputeId: ids.dp, orderId: ids.oid });
    expect(r).toMatchObject({ outcome: 'restored', registrationIds: [ids.rid], seatsReturned: [{ ticketTypeId: 'main-conference', quantity: 1 }] });
    if (r.outcome !== 'restored') throw new Error('not restored');
    await real.restoreEntitlements(store, ids.oid, r.entitlements);

    const o = (await order(ids.oid).get()).data()!;
    expect(o.status).toBe('paid');
    expect(o.disputedAt).toBeUndefined();
    expect(o.purchasedAt.toDate().toISOString()).toBe(purchasedAt.toISOString());
    expect((await reg(ids.rid).get()).data()).toMatchObject({ status: 'active', ticketType: 'Main Conference', orderId: ids.oid });
    expect((await ent(ids.uid).get()).data()).toMatchObject({ source: 'order', orders: [ids.oid] });
  });

  it('a win counts the seat again in the same transaction that closes the hold (T604 #1)', async () => {
    const tier = store.collection(COLLECTIONS.ticketTypes).doc('main-conference');
    await tier.set({ eventId: EVENT_ID, name: 'Main Conference', quantitySold: 10 });
    await openDispute();
    const r = await real.restoreWonDispute(store, { disputeId: ids.dp, orderId: ids.oid });
    expect(r).toMatchObject({ outcome: 'restored', seatsUncounted: [] });
    expect((await tier.get()).data()!.quantitySold).toBe(11);
    // The hold is closed by the same commit, so a retry sees it done and the count is not doubled.
    expect(await real.disputeAlreadyClosed(store, ids.dp)).toBe('restored');
    expect(await real.restoreWonDispute(store, { disputeId: ids.dp, orderId: ids.oid })).toEqual({ outcome: 'already', state: 'restored' });
    expect((await tier.get()).data()!.quantitySold).toBe(11);
    await tier.delete();
  });

  it('a tier deleted since the sale is skipped and named, and the restore still goes through', async () => {
    await store.collection(COLLECTIONS.ticketTypes).doc('main-conference').delete();
    await openDispute();
    const r = await real.restoreWonDispute(store, { disputeId: ids.dp, orderId: ids.oid });
    expect(r).toMatchObject({ outcome: 'restored', seatsUncounted: ['main-conference'] });
    expect((await store.collection(COLLECTIONS.ticketTypes).doc('main-conference').get()).exists).toBe(false);
    expect((await order(ids.oid).get()).data()!.status).toBe('paid');
  });

  it('a replayed win, and a replayed opening, change nothing', async () => {
    await openDispute();
    await real.restoreWonDispute(store, { disputeId: ids.dp, orderId: ids.oid });
    const after = (await order(ids.oid).get()).updateTime;
    expect(await real.restoreWonDispute(store, { disputeId: ids.dp, orderId: ids.oid })).toEqual({ outcome: 'already', state: 'restored' });
    expect((await order(ids.oid).get()).updateTime?.isEqual(after!)).toBe(true);
    expect(await real.disputeAlreadyClosed(store, ids.dp)).toBe('restored');
  });

  it('a refund after the dispute opened is not resurrected', async () => {
    await openDispute();
    await order(ids.oid).update({ status: 'refunded', refundedCents: 79900 });
    const r = await real.restoreWonDispute(store, { disputeId: ids.dp, orderId: ids.oid });
    expect(r).toEqual({ outcome: 'blocked', because: ['the order is now refunded'] });
    expect((await order(ids.oid).get()).data()!.status).toBe('refunded');
    expect((await reg(ids.rid).get()).data()!.status).toBe('cancelled');
    expect(await real.restoreWonDispute(store, { disputeId: ids.dp, orderId: ids.oid })).toEqual({ outcome: 'already', state: 'blocked' });
  });

  it('a ticket an organizer changed since blocks the whole restore', async () => {
    await openDispute();
    await reg(ids.rid).update({ ticketType: 'Workshops' });
    const r = await real.restoreWonDispute(store, { disputeId: ids.dp, orderId: ids.oid });
    expect(r.outcome).toBe('blocked');
    expect((await order(ids.oid).get()).data()!.status).toBe('cancelled');
  });

  it('a badge kept for Workshops goes back to its full ticket, and the other order with it', async () => {
    const addedAt = new Date('2026-11-02T10:00:00Z');
    await order(ids.oid2).set({ eventId: EVENT_ID, email: 'buyer@example.com', status: 'paid', totalCents: 10000, extraRegistrationIds: [ids.rid] });
    await reg(ids.rid).update({
      extras: [{ tierId: 'workshops', name: 'Workshops', orderId: ids.oid2, seat: 0, addedAt }],
      extraNames: ['Workshops'],
    });
    await openDispute(async () => {
      const kept = await releaseAdmission(store as never, ids.rid, ids.oid);
      expect(kept.kept).toBe(true);
    });
    expect((await reg(ids.rid).get()).data()!.ticketType).toBe('Workshops');

    expect((await real.restoreWonDispute(store, { disputeId: ids.dp, orderId: ids.oid })).outcome).toBe('restored');
    const r = (await reg(ids.rid).get()).data()!;
    expect(r).toMatchObject({ status: 'active', ticketType: 'Main Conference', orderId: ids.oid, seat: 0, extraNames: ['Workshops'] });
    expect(r.extras).toHaveLength(1);
    expect(r.releasedAdmissions).toBeUndefined();
    expect((await order(ids.oid2).get()).data()!.extraRegistrationIds).toEqual([ids.rid]);
  });

  it('a win that arrives first blocks the late opening', async () => {
    expect(await real.restoreWonDispute(store, { disputeId: ids.dp, orderId: ids.oid })).toEqual({ outcome: 'nothing' });
    expect(await real.disputeAlreadyClosed(store, ids.dp)).toBe('closed_before_open');
  });

  it('a dispute opened before holds existed is raised by hand', async () => {
    await order(ids.oid).update({ status: 'cancelled', disputedAt: adminFs.Timestamp.now() });
    expect(await real.restoreWonDispute(store, { disputeId: ids.dp, orderId: ids.oid })).toEqual({ outcome: 'unrecorded', orderStatus: 'cancelled' });
  });
});
