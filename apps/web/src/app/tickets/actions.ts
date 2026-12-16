'use server';

import { randomUUID } from 'node:crypto';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { demoCheckoutAllowed } from '@/lib/demo-checkout';
import { brandingSettings, ticketSalesOpen } from '@/lib/data';
import { buyerFeeCents, merchTotalCents, type MerchLine } from '@kgc/shared';
import {
  MERCH_SAVE_FAILED,
  merchFromForm,
  merchLineItem,
  merchMetadata,
  merchProductIds,
  merchSummary,
  recordMerchCart,
} from '@/lib/merch-checkout';
import { activeMerch } from '@/lib/merch';
import { fulfilOrder } from '@/lib/fulfil-order';
import { mintOrderToken } from '@/lib/order-token';
import { siteOrigin, stripe, stripeEnabled } from '@/lib/stripe';
import { nextSaleChange, tierById, tierFulfilment } from '@/lib/catalogue';
import { offerFromToken, withWaitlistClaim } from '@/lib/registration-policy';
import { checkoutExpiresAt } from '@/lib/checkout-expiry';
import { checkExtraSeats } from '@/lib/extras-check';
import { orderSeatsForExtras } from '@kgc/shared';
import { ATTRIBUTION_COOKIE, validCode } from '@/lib/campaign-links';
import { CHECKOUT_SOURCE } from '@/lib/checkout-source';
import { readReferralCookies, referralMetadata, type CapturedReferral } from '@/lib/referral-capture';
import { activeForm, stashAnswers } from '@/lib/question-forms';
import { validateAnswers, type AnswerValue } from '@kgc/scripts/src/lib/question-forms';
import type { Tier } from '@/lib/tickets';
import { SITE } from '@/lib/site';
import { checkoutCallerIp, checkoutStartAllowed } from '@/lib/checkout-limit';
import { recordCartOrder, type CartSeat } from './cart-order';
import {
  GROUP_RATE_MIN_SEATS,
  GROUP_RATE_PERCENT,
  MAX_NAME,
  MAX_SEATS,
  countsForGroupRate,
  groupRatePrice,
  priceSeats,
  cleanText,
  collectSeats,
  groupSeatsIntoLines,
  seatsPerTier,
  validateSeats,
  type SeatInput,
} from './seats-core';

/**
 * Starting a purchase.
 *
 * Everything that decides what is charged happens here, on the server. The
 * form posts a *tier id*, never a price — a price in a form field is a price
 * the buyer can edit, and the classic version of this bug charges $1 for a
 * $1,199 ticket. `tierById` is the only thing that turns an id into money.
 *
 * ── There is exactly one way out of this function with a ticket ─────────────
 *
 * Stripe. There used to be a second: with no `STRIPE_SECRET_KEY` the site wrote
 * the registration itself and, under `DEMO_MODE=1`, stamped the order `paid`.
 * That branch is gone. A deployment with no payment processor now refuses to
 * sell rather than handing out free tickets — the argument the deleted
 * `lib/demo.ts` made for itself and then did not follow.
 *
 * The refusal names the variable, because the only person who can ever see this
 * error is the one who can fix it: an unconfigured site has no customers yet.
 *
 * ── More than one seat ──────────────────────────────────────────────────────
 *
 * This built one line item with `quantity: 1` and nothing else, which meant
 * three colleagues on one card were three separate purchases and an extra pass
 * alongside a booth was a fourth. Both are now one session: seats are collected
 * on the form, grouped by tier, and each group becomes a Stripe line item with
 * a **real quantity**, so Stripe does the arithmetic and the receipt says
 * "Main Conference × 3".
 *
 * The constraint that shapes it is not Stripe's, it is ours: a registration is
 * keyed by email address, so three seats need three addresses. `seats-core.ts`
 * holds that rule and the checks around it; `cart-order.ts` explains why the
 * seat list is written to Firestore before the redirect rather than carried in
 * Stripe metadata.
 */

export interface CheckoutState {
  error?: string;
  /**
   * Per-question problems, keyed by field id, so each renders beside its own
   * input rather than as one sentence at the top listing four things.
   */
  fieldErrors?: Record<string, string>;
}

/**
 * Everything both buy buttons have to agree about, in one place.
 *
 * There are two ways off this form: Stripe, and the localhost-only rehearsal
 * button that skips it. They must apply *identical* rules — the same price
 * lookup, the same seat validation, the same capacity check, the same
 * questions — or the rehearsal stops rehearsing anything. The moment the demo
 * path has its own shortened validation is the moment it starts succeeding on
 * inputs the real one rejects, which is the one thing a demo must never do.
 *
 * So this function is the whole of the decision, and each caller does nothing
 * afterwards but arrange payment (or, for the demo, decline to).
 *
 * ⚠️ It is not a pure function: it stashes the buyer's answers as its last act,
 * so it must not be called speculatively. Both callers do their own fail-closed
 * check *before* reaching it, for the reason `startCheckout` gives — a
 * misconfigured deployment must not leave a trail of `pendingAnswers` documents
 * belonging to purchases that were never possible.
 */
/**
 * Either a `CheckoutState` to hand straight back to the form, or the settled
 * facts of a purchase. The failure arm is the form state itself rather than a
 * wrapper, so every refusal below reads exactly as it did when this code was
 * inline — `return { error: … }` — and the callers narrow on `'ok' in`.
 */
type Prepared =
  | CheckoutState
  | {
      ok: true;
      name: string;
      email: string;
      seats: SeatInput[];
      /** Every tier the seats name, read once each from Firestore. */
      tiers: Map<string, Tier | undefined>;
      /** The buyer's own tier — the one the order and the receipt are named for. */
      primary: Tier;
      answersRef?: string;
      campaignCode?: string;
      /** An attendee's invite code and UTMs, from the cookies the middleware set. */
      referral: CapturedReferral;
      origin: string;
      /**
       * The buyer fee, or 0. Only charged while `settings/branding.
       * chargeBuyerFee` is on, which it is not by default.
       */
      feeCents: number;
      /**
       * Each seat's list and charged price, in `seats` order, with the group
       * rate applied where it is due (`priceSeats`). Worked out here from the
       * catalogue, never from anything the form posted.
       */
      pricing: ReturnType<typeof priceSeats>;
      /**
       * Merch on the same order (T380), priced here from `merchItems`. Not a
       * seat: no group rate, no buyer fee, no capacity.
       */
      merch: MerchLine[];
    };

async function prepareCheckout(form: FormData): Promise<Prepared> {
  const name = cleanText(String(form.get('name') ?? ''));
  const email = String(form.get('email') ?? '').trim();
  const tierId = String(form.get('tier') ?? '');
  /**
   * Seat one is the buyer, the rest are the extra attendees.
   *
   * Deliberately the same three parallel arrays the invoice form posts —
   * `seatName`, `seatEmail`, `seatTier` — rather than a second encoding. One
   * shape means one parser, one set of rules and one place where "two seats on
   * one address is one badge" is enforced; the alternative is two forms that
   * agree until somebody changes one of them.
   *
   * The buyer is prepended rather than being row one of the same list because
   * their name and address are the fields that were already on this form, and
   * moving them into the seat list would have renamed the inputs that every
   * other part of this action, the questions and the Stripe customer record all
   * read.
   */
  const extraNames = form.getAll('seatName').map((v) => String(v));
  const extraEmails = form.getAll('seatEmail').map((v) => String(v));
  const extraTiers = form.getAll('seatTier').map((v) => String(v));

  const postedSeats: SeatInput[] = [
    { name, email, tierId },
    ...collectSeats(
      extraNames.map((n, i) => ({
        name: n,
        email: extraEmails[i] ?? '',
        // An extra seat with no tier of its own takes the buyer's, which is
        // what the form defaults it to and what "three of these, please" means.
        tierId: extraTiers[i] || tierId,
      })),
    ),
  ];

  /**
   * The price comes from Firestore, keyed by the ids the form posted — never
   * from the form itself. A price in a form field is a price the buyer can
   * edit, and the classic version of that bug charges $1 for a $1,199 ticket.
   *
   * Read once per distinct tier and memoised, because a three-seat purchase on
   * one tier should be one read rather than three, and because two seats on the
   * same tier must be priced from the same document even if an organizer edits
   * it mid-request.
   */
  const tiers = new Map<string, Tier | undefined>();
  for (const seat of postedSeats) {
    if (!tiers.has(seat.tierId)) tiers.set(seat.tierId, await tierById(seat.tierId));
  }

  /**
   * Extras (Workshops) after the admission tickets they are added to, so
   * fulfilment issues Main Conference before it adds Workshops to it. A buyer
   * who chose Workshops for themselves and added a Main Conference seat for
   * the same address gets the two swapped: same person, same price.
   */
  const seats = orderSeatsForExtras(postedSeats, (id) => tiers.get(id)?.kind === 'extra');

  const primary = tiers.get(seats[0].tierId);
  if (!primary) return { error: 'Choose a ticket type.' };

  /**
   * Shape first, money second.
   *
   * A blank name on seat three is a cheaper thing to discover than a sold-out
   * tier, and running the checks in this order means the buyer never gets
   * "sold out" for a form they were going to have to fix anyway.
   */
  const problem = validateSeats(postedSeats);
  if (problem) {
    /**
     * Seat one is the buyer's own name and email fields, which are not numbered
     * on screen, so numbering them in the error would point at nothing. Every
     * other seat is a labelled "Attendee N" card and is named as such.
     */
    const who = problem.index === 0 ? '' : `Attendee ${problem.index + 1}: `;
    switch (problem.kind) {
      case 'empty':
        return { error: 'Enter the attendee’s full name.' };
      case 'too-many':
        return {
          error:
            `This form handles up to ${MAX_SEATS} attendees on one card. ` +
            'For a larger group, request an invoice instead.',
        };
      case 'name':
        return {
          error: who ? `${who}enter a full name.` : 'Enter the attendee’s full name.',
        };
      case 'name-long':
        return {
          error: who
            ? `${who}the name is too long. Use at most ${MAX_NAME} characters.`
            : `The name is too long. Use at most ${MAX_NAME} characters.`,
        };
      case 'email':
        return {
          error: who ? `${who}enter a valid email address.` : 'Enter a valid email address.',
        };
    }
  }

  /**
   * Re-check availability here, not only in the UI.
   *
   * The tickets page disables a sold-out option, but the form posts a tier id
   * and anything that can POST can post a closed one. This is the check that
   * counts; the disabled option is a courtesy.
   */
  for (const seat of seats) {
    const tier = tiers.get(seat.tierId);
    if (!tier) return { error: 'Choose a ticket type for every attendee.' };
    if (!tier.onSale) {
      return { error: `${tier.name} is not available (${(tier.unavailableReason ?? 'sales closed').toLowerCase()}).` };
    }
    /**
     * Stripe will not accept a session mixing currencies, and finding that out
     * from Stripe's own error is a worse message than finding it out here. The
     * invoice form makes the same check for the same reason.
     */
    if (tier.currency !== primary.currency) {
      return { error: 'All attendees on one purchase must use the same currency.' };
    }
  }

  /**
   * Capacity, asked as "are there N seats left" rather than "is it on sale".
   *
   * ⚠️ Still a **counter, not a reservation** — nothing here holds a seat
   * across the Checkout redirect, and two buyers can both pass this check and
   * both pay. `TicketTypeDoc.quantitySold` says so at length and building a
   * reservation is deliberately out of scope. What this closes is narrower and
   * entirely real: `onSale` answers "is there at least one seat", which was the
   * only question a single-seat purchase could ask, so a three-seat purchase
   * against a tier with one seat left used to sail through and oversell by two.
   *
   * Refusing rather than flagging, because no money has moved yet. That is the
   * opposite of the choice `invoice.paid` makes, and for the opposite reason:
   * there the money has arrived and refusing to register somebody who has paid
   * would be the worse failure.
   */
  /**
   * A bundle takes a seat from each of its parts as well as its own, so a cart
   * of one "Main Conference + Continuing education units" and one Main
   * Conference asks Main Conference for two (T257 #8).
   */
  const demand = new Map<string, number>();
  const want = (id: string, n: number) => demand.set(id, (demand.get(id) ?? 0) + n);
  for (const [seatTierId, wanted] of seatsPerTier(seats)) {
    want(seatTierId, wanted);
    for (const part of (await tierFulfilment(seatTierId))?.bundleOf ?? []) want(part, wanted);
  }
  for (const [seatTierId, wanted] of demand) {
    const fulfilment = await tierFulfilment(seatTierId);
    if (fulfilment?.remaining !== undefined && fulfilment.remaining < wanted) {
      const left = fulfilment.remaining;
      return {
        error:
          `${fulfilment.name} has ${left === 0 ? 'no seats' : left === 1 ? 'only 1 seat' : `only ${left} seats`} ` +
          `left, and you asked for ${wanted}. Nothing was charged.`,
      };
    }
  }

  /**
   * Workshops goes on a Main Conference badge: held already, or bought for the
   * same person here. Refused before any money moves; see `extras-check.ts`.
   */
  const extraProblem = await checkExtraSeats(seats, tiers);
  if (extraProblem) return { error: extraProblem };

  // Merch, priced from the items on sale now; ids only come from the form.
  const merch = await merchFromForm(form, primary.currency);
  if (!Array.isArray(merch)) return merch;

  /**
   * The organizer's registration questions.
   *
   * Validated here rather than trusting the browser — `required` on an input is
   * a courtesy, and anything that can POST can post without it. The shared
   * validator in `@kgc/scripts` is the same code the organizer's editor checks
   * against, so a question the dashboard accepts cannot be one this rejects.
   *
   * Fields the chosen tier does not ask are *dropped*, not rejected: a buyer who
   * filled the form and then changed tier has done nothing wrong.
   *
   * ⚠️ Asked once, of the buyer, and stored on the buyer's registration —
   * **not per seat.** A dietary requirement belongs to a person, and this form
   * has no way to ask three people three sets of questions; the extra seats'
   * answers are collected by the organizer afterwards. Widening the form to ask
   * them here is a real improvement and a separate one.
   */
  const { fields } = await activeForm(primary.audience);
  const posted: Record<string, AnswerValue | undefined> = {};
  for (const f of fields) {
    const values = form.getAll(`q_${f.id}`).map((v) => String(v));
    if (values.length === 0) continue;
    posted[f.id] = f.kind === 'multi-choice' ? values : values[0];
  }

  const checked = validateAnswers(fields, primary.baseTierId ?? primary.id, posted);
  if (!checked.ok) {
    return {
      error: 'Some of the registration questions need an answer.',
      fieldErrors: checked.errors,
    };
  }

  /**
   * Stashed before the redirect, because the registration these belong to does
   * not exist yet — it is created by the webhook, seconds or retries later.
   * Returns undefined when there is nothing to store or the write failed; a
   * failure to record a dietary preference must never stop a ticket being sold.
   */
  const answersRef = await stashAnswers({
    answers: checked.answers,
    email,
    ticketTypeId: primary.id,
  });

  const h = await headers();
  const origin = siteOrigin(h.get('host'), h.get('x-forwarded-proto'));

  /**
   * Which tracked link, if any, this buyer arrived through.
   *
   * Set by `/r/{code}` up to thirty days ago and read here rather than passed
   * through the form, because a form field is a field the buyer can edit and
   * attribution that a visitor can forge is attribution that decides a referral
   * contest incorrectly.
   *
   * Re-validated even though the redirect route wrote it: a cookie is client
   * storage, so its contents arrive from the browser and are not trustworthy
   * merely because we put them there. An unparseable value is dropped rather
   * than carried into Stripe metadata.
   */
  const jar = await cookies();
  const ref = jar.get(ATTRIBUTION_COOKIE)?.value ?? '';
  const campaignCode = validCode(ref) ? ref : undefined;
  // The same reasoning for an attendee's invite: cookies, re-validated.
  const referral = readReferralCookies((cookieName) => jar.get(cookieName)?.value);

  /**
   * The buyer fee, worked out on the ticket subtotal here on the server, like
   * every other figure on this path. Off unless an organizer has switched it on.
   */
  const pricing = priceSeats(seats.map((seat) => tiers.get(seat.tierId)!));
  const subtotalCents = pricing.seats.reduce((sum, seat) => sum + seat.chargedCents, 0);
  const feeCents = (await brandingSettings()).chargeBuyerFee ? buyerFeeCents(subtotalCents) : 0;

  return { ok: true, name, email, seats, tiers, primary, answersRef, campaignCode, referral, origin, feeCents, pricing, merch };
}


/**
 * Stripe's refusal of `payment_method_types: ['link']`, which it gives when Link
 * is not switched on for the account. Matched on the parameter it names, so any
 * other refusal still reaches the buyer as one.
 */
function isLinkRefusal(err: unknown): boolean {
  const e = err as { type?: string; param?: string; message?: string };
  return (
    e?.type === 'StripeInvalidRequestError' &&
    (e.param?.startsWith('payment_method_types') === true || /\blink\b/i.test(e.message ?? ''))
  );
}

/** The buyer fee as its own Stripe line, so the receipt shows it apart from the tickets. */
function feeLine(feeCents: number, primary: Tier) {
  return {
    quantity: 1,
    price_data: {
      currency: primary.currency,
      unit_amount: feeCents,
      product_data: { name: 'Buyer fee', tax_code: primary.taxCode },
    },
  };
}

/**
 * How a ticket is described to Stripe when it has no product of its own.
 */
function productData(tier: Tier, groupRate = false) {
  return {
    name: `KGC 2027: ${tier.name}${groupRate ? ' (group rate)' : ''}`,
    description: tier.tagline,
    /**
     * `txcd_20030000` is Stripe's "General - Services" code, which is
     * what their own ticketing guide specifies for admission.
     *
     * The subtlety worth knowing: an event ticket is taxed where the
     * *event happens*, not where the buyer lives — unlike almost
     * everything else Stripe Tax handles. KGC is at Jay Conference Bryant Park,
     * New York, so the relevant jurisdiction is New York, and
     * a buyer in Berlin owes New York's treatment rather than German
     * VAT. That is configured on the Stripe side by setting the
     * event's location; getting it wrong is a filing problem, not a
     * display bug.
     */
    tax_code: tier.taxCode,
  };
}

export async function startCheckout(
  _prev: CheckoutState,
  form: FormData,
): Promise<CheckoutState> {

  /**
   * Fail closed, before anything is written or stashed.
   *
   * First, so that a misconfigured deployment cannot leave a trail of
   * `pendingAnswers` documents belonging to purchases that were never possible.
   * The message names the variable rather than saying "temporarily unavailable"
   * — that phrasing has cost this project a day before, and the audience for
   * this string is whoever deployed the site.
   */
  if (!stripeEnabled()) {
    console.error('[checkout] refused: STRIPE_SECRET_KEY is not set, so no payment can be taken');
    return {
      error: 'Ticket sales are not open yet. Nothing was charged.',
    };
  }
  // Switched off under Marketing > Event Website.
  if (!(await ticketSalesOpen())) {
    return { error: 'Ticket sales are not open yet. Nothing was charged.' };
  }
  // Before anything is read or written: see `checkout-limit.ts`.
  if (!(await checkoutStartAllowed(checkoutCallerIp(await headers())))) {
    return {
      error: 'Too many checkouts started from this connection. Wait a few minutes and try again. Nothing was charged.',
    };
  }

  /**
   * An offer link from the waitlist (T567). The seat it holds is counted as
   * taken for everybody else; inside this scope the catalogue leaves it out,
   * so the person it was offered to can buy it. A token that is bad, expired
   * or already used has no effect.
   */
  const offer = await offerFromToken(String(form.get('waitlist') ?? '') || undefined);
  const prepared = await withWaitlistClaim(offer?.id, () => prepareCheckout(form));
  if (!('ok' in prepared)) return prepared;
  const { name, email, seats, tiers, primary, answersRef, campaignCode, referral, origin, feeCents, pricing, merch } = prepared;

  // ---------------------------------------------------------------------
  // Hosted Stripe Checkout. The buyer leaves this origin entirely, so no card
  // data touches our server or our DOM — that is the reason for Checkout over
  // Elements, and it is what keeps this site in PCI SAQ A.
  // ---------------------------------------------------------------------

  /**
   * One line item per tier, with the number of seats on it as the quantity.
   *
   * This is the whole of the multi-quantity change as far as Stripe is
   * concerned. Three seats on one tier are `quantity: 3` on one line rather
   * than three lines or three sessions, so Stripe multiplies, Stripe applies
   * tax, Stripe applies the promotion code, and the receipt reads the way a
   * receipt for three tickets should. `amount_total` on the session is then the
   * figure the order records — we never recompute it.
   */
  const lines = groupSeatsIntoLines(seats);

  // Merch: the priced cart is saved here and the session carries its ref (T387).
  let merchRef: string | undefined;
  if (merch.length > 0) {
    try {
      merchRef = await recordMerchCart(merch);
    } catch (err) {
      console.error('[checkout] could not save the merch cart', err);
      return { error: MERCH_SAVE_FAILED };
    }
  }

  let sessionId: string;
  let url: string | null;
  /**
   * Sell each tier as its own Stripe product when it has one.
   *
   * A tier gets `stripeProductId` the first time the dashboard limits a
   * discount code to it, and Stripe matches that restriction by product. The
   * product is what makes "20% off Main Conference" come off the Main
   * Conference line and nothing else. Without one, Stripe mints a throwaway
   * product per session and a restricted code has nothing to match.
   */
  let useProducts = true;
  /**
   * Merch items with a Stripe product of their own sell as it, so a promo code
   * limited to the T-shirt (the alumni code, T582) comes off the shirt and
   * nothing else. Read only when the cart has merch.
   */
  const merchProducts = merch.length > 0 ? merchProductIds(await activeMerch()) : new Map<string, string>();
  /**
   * Card, and Link (Stripe's saved-card wallet), and nothing slower (T257 #3).
   *
   * With no list the methods came from the shared account's dashboard settings,
   * so a bank debit switched on for another part of the business would appear
   * here too, and its buyer is told nothing was charged while the money is in
   * flight. If Stripe refuses Link (not switched on for the account), the
   * session is made again with card alone rather than not at all.
   */
  let paymentMethods: ('card' | 'link')[] = ['card', 'link'];
  /**
   * The session ends within the hour, or when the price or the sales window
   * next changes if that is sooner, so nobody pays yesterday's price for a
   * ticket that has since gone up or closed (T257 #6). Stripe allows 30 minutes
   * at the shortest; see `checkout-expiry.ts`.
   */
  const now = new Date();
  const expiresAt = checkoutExpiresAt(now, await nextSaleChange([...new Set(seats.map((s) => s.tierId))], now));
  try {
    const create = () => stripe().checkout.sessions.create({
      mode: 'payment',
      customer_email: email,
      payment_method_types: paymentMethods,
      expires_at: expiresAt,
      line_items: [
        ...lines.map((line) => {
          // Non-null: every tier id in `lines` came from `seats`, and the loop
          // above returned an error for any seat whose tier failed to load.
          const tier = tiers.get(line.tierId)!;
          /**
           * The group rate goes into the unit price, not into a Stripe
           * discount, and the Stripe page says why the price is lower in
           * `custom_text` below. A group cart takes no promotion code since
           * T266 (see `allow_promotion_codes`), so the rate is the discount.
           * The line keeps its tier's product, so a code limited to that
           * product still matches it on a one-seat purchase.
           */
          const rated = pricing.applies && countsForGroupRate(tier);
          const unit = rated ? groupRatePrice(tier.priceCents).priceCents : tier.priceCents;
          return {
            quantity: line.quantity,
            price_data: {
              currency: tier.currency,
              unit_amount: unit,
              ...(useProducts && tier.stripeProductId
                ? { product: tier.stripeProductId }
                : { product_data: productData(tier, rated) }),
            },
          };
        }),
        ...(feeCents > 0 ? [feeLine(feeCents, primary)] : []),
        ...merch.map((line) =>
          merchLineItem(line, primary.currency, useProducts ? merchProducts.get(line.itemId) : undefined),
        ),
      ],

      /**
       * Let Stripe compute tax rather than us.
       *
       * `automatic_tax` is inert until tax is registered and enabled in the
       * Stripe dashboard, so turning it on here is safe before that happens and
       * removes a code change from the day it does. Nexus monitoring — being
       * told when ticket sales cross a state's registration threshold — is the
       * part that is genuinely hard to do by hand.
       */
      automatic_tax: { enabled: true },

      /**
       * Discount codes, which a conference always ends up needing: speakers,
       * sponsors' allocations, early-bird, academic rates. Stripe owns the
       * codes and their limits, so there is no coupon table here to keep in
       * step with theirs.
       *
       * ⚠️ **One seat only** (T257 #2). Stripe redeems a code once per
       * session and applies a percent-off coupon to every unit on it, so one
       * 100% speaker code on a ten-seat cart was ten free tickets while the
       * code still showed a single use. A group buys at the group rate; a
       * code holder buys their own ticket. Fulfilment also flags any
       * multi-seat order that comes out free, in case a code reaches one
       * some other way.
       */
      allow_promotion_codes: seats.length === 1,

      // Said on Stripe's own page, under the pay button, because a line
      // carrying its tier's product keeps the product's name.
      ...(pricing.applies || merch.length > 0
        ? {
            custom_text: {
              submit: {
                message: [
                  pricing.applies
                    ? `Group rate: ${GROUP_RATE_PERCENT}% off each in-person ticket is already in these prices ` +
                      `(${GROUP_RATE_MIN_SEATS} or more in-person tickets).`
                    : '',
                  merch.length > 0 ? merchSummary(merch, 1200 - 300) : '',
                ]
                  .filter(Boolean)
                  .join(' '),
              },
            },
          }
        : {}),

      /**
       * A billing address is not vanity — it is what `automatic_tax` needs to
       * reason about the buyer, and what a company needs on an invoice.
       */
      billing_address_collection: 'required',
      /**
       * Carried through to the webhook, which has no other way to learn the
       * attendee's name or which tier was bought — the buyer left this origin
       * and the session is all that comes back.
       *
       * `campaignCode` is only added when there is one. Stripe rejects an
       * `undefined` metadata value, and writing an empty string instead would
       * put `campaignCode: ''` on every unattributed order, which reads as "no
       * campaign" in a way that is indistinguishable from "field not set" only
       * until somebody filters on it.
       *
       * ⚠️ `seats` is a **count, not the seat list**. The list lives in the
       * order document, for the reason `cart-order.ts` sets out at length: a
       * metadata value is capped at 500 characters, and the invoice path has
       * already proved what happens when an attendee list is truncated to fit
       * — it parses to nothing and the webhook registers nobody. This number is
       * a cross-check the webhook can log against what it actually found.
       */
      metadata: {
        // The webhook fulfils only sessions carrying this; see checkout-source.ts.
        source: CHECKOUT_SOURCE,
        tier: primary.id,
        ticketType: primary.name,
        name,
        seats: String(seats.length),
        ...(campaignCode ? { campaignCode } : {}),
        ...referralMetadata(referral),
        ...(feeCents > 0 ? { buyerFeeCents: String(feeCents) } : {}),
        ...(pricing.applies ? { groupRate: `${GROUP_RATE_PERCENT}%`, groupDiscountCents: String(pricing.discountCents) } : {}),
        // A reference, not the answers themselves: metadata caps at 500
        // characters per value, and a long-text answer would silently truncate.
        ...(answersRef ? { answersRef } : {}),
        ...merchMetadata(merchRef, merch),
        // The waitlist row whose held seat this buys; fulfilment marks it bought.
        ...(offer ? { waitlistId: offer.id } : {}),
      },
      success_url: `${origin}/checkout/return?session_id={CHECKOUT_SESSION_ID}`,
      // Back to the checkout page with the tier intact, not to `/tickets`,
      // which no longer has a form on it — returning there would throw away
      // everything the buyer typed and show them a price list instead.
      cancel_url: `${origin}/tickets/checkout?tier=${encodeURIComponent(primary.id)}&cancelled=1`,
    });

    let session;
    try {
      session = await create().catch((err) => {
        // Link not switched on for the account: card alone, as before T257.
        if (!isLinkRefusal(err)) throw err;
        console.error('[checkout] Stripe refused Link; retrying with card only', err);
        paymentMethods = ['card'];
        return create();
      });
    } catch (err) {
      /*
       * A product archived or deleted in Stripe's own dashboard would otherwise
       * stop every sale of that ticket. The retry describes the ticket inline,
       * as before products existed, so it still sells at the right price. The
       * only loss is that a code limited to that product will not apply, which
       * errs toward full price rather than a discount nobody meant to give.
       */
      if (!lines.some((line) => tiers.get(line.tierId)?.stripeProductId) && !merch.some((l) => merchProducts.has(l.itemId))) {
        throw err;
      }
      console.error('[checkout] Stripe refused a ticket product; retrying without products', err);
      useProducts = false;
      session = await create();
    }
    sessionId = session.id;
    url = session.url;
  } catch (err) {
    // A bad key, a Stripe outage or a rate limit. The buyer gets a sentence
    // they can act on rather than a 500 page; the detail goes to the server
    // log, because a Stripe error message can name the account.
    console.error('[checkout] Stripe session creation failed', err);
    // Stripe answered and refused the request: retrying the same form will
    // not help, and "could not reach" would be the wrong reason (T135, S6).
    if ((err as { type?: string }).type === 'StripeInvalidRequestError') {
      return {
        error: `The payment processor did not accept this checkout. Nothing was charged. Email ${SITE.contactEmail} and we will sort it out.`,
      };
    }
    return { error: 'We could not reach the payment processor. Nothing was charged. Please try again.' };
  }

  if (!url) return { error: 'Stripe did not return a checkout URL. Try again.' };

  /**
   * Write down who the other seats are, before sending anybody to pay.
   *
   * ⚠️ **The one write on this path that refuses rather than degrades.**
   * Everything in the webhook is best-effort because the ticket already exists
   * by the time it runs; this runs before any money moves and it is the only
   * record of seats two and three. Losing it means the buyer pays for three
   * people and one of them gets a ticket — silently, discovered at the door.
   *
   * So a failure here returns an error and does **not** redirect. The Stripe
   * session that was just created is simply never visited and expires on its
   * own; an abandoned session costs nothing and charges nobody.
   *
   * Single-seat purchases skip this entirely and behave exactly as before: the
   * seat list is the reason for the document, and one seat is fully recoverable
   * from the session's own `customer_details`.
   */
  if (seats.length > 1) {
    const cartSeats: CartSeat[] = seats.map((seat, i) => {
      const tier = tiers.get(seat.tierId)!;
      const price = pricing.seats[i];
      return {
        name: seat.name,
        email: seat.email,
        ticketType: tier.name,
        ticketTypeId: tier.id,
        priceCents: price.chargedCents,
        ...(price.discountCents > 0 ? { listPriceCents: price.listCents, groupDiscountCents: price.discountCents } : {}),
      };
    });

    try {
      await recordCartOrder({
        sessionId,
        buyerEmail: email,
        buyerName: name,
        seats: cartSeats,
        currency: primary.currency,
        campaignCode,
        feeCents,
        merch,
      });
    } catch (err) {
      console.error('[checkout] could not record the seat list for', sessionId, err);
      return {
        error:
          'We could not save the attendee list, so we have not taken you to payment. ' +
          'Nothing was charged. Please try again.',
      };
    }
  }

  // Outside the try: `redirect` signals by throwing, and catching it here
  // would turn every successful checkout into the error branch above.
  redirect(url);
}

/**
 * The rehearsal button: a real ticket, with the payment step skipped.
 *
 * ── Why this exists, given that the same branch was deliberately deleted ────
 *
 * `lib/stripe.ts` records removing exactly this — a path that completed a
 * registration with no payment processor, gated behind `DEMO_MODE=1` — and the
 * argument was right: a reachable deployment that hands out free tickets hands
 * out free tickets. What brought it back is narrower. A Stripe **test card**
 * only exercises half the system, because the half that matters most for a demo
 * lives in the webhook: the confirmation email, the Firebase Auth account and
 * its `registered` claim, the entitlements, and `quantitySold` moving. With no
 * `stripe listen` forwarding to a laptop, none of that happens, and the demo
 * ends on a ticket that cannot sign into the app.
 *
 * ── What makes it safe is not a flag ────────────────────────────────────────
 *
 * `demoCheckoutAllowed()` is `NODE_ENV !== 'production'` **and** a localhost
 * host, and the first half is fixed at build time — so on the Netlify sites
 * this function's body is unreachable code and no environment variable anybody
 * sets can wake it. That is deliberately not the `DEMO_MODE` design: a variable
 * is a thing that can be set on the wrong deployment by accident.
 *
 * ── Why it validates through `prepareCheckout` ──────────────────────────────
 *
 * Because a demo that accepts input the real checkout rejects is worse than no
 * demo. Same price lookup from Firestore by tier id, same seat rules, same
 * sold-out and capacity checks, same registration questions. The *only* thing
 * this skips is Stripe.
 *
 * ── And why the order says `demo` ───────────────────────────────────────────
 *
 * `channel: 'demo'` is what `scripts/ops/reset-demo-sales.mjs` scopes to, so a
 * rehearsal is one command to undo and cannot take a real order with it. A
 * demo purchase that looked like a real one would silently pollute the revenue
 * figures on the organizer dashboard with no way to tell the two apart.
 */
export async function completeDemoCheckout(
  _prev: CheckoutState,
  form: FormData,
): Promise<CheckoutState> {
  /**
   * Fail closed first, before `prepareCheckout` stashes anything — the same
   * ordering, and for the same reason, as the `stripeEnabled()` refusal above.
   */
  if (!(await demoCheckoutAllowed())) {
    return {
      error:
        'The demo checkout is only available on localhost. Nothing was charged and no ' +
        'registration was created.',
    };
  }

  const prepared = await prepareCheckout(form);
  if (!('ok' in prepared)) return prepared;
  const { name, email, seats, tiers, primary, answersRef, campaignCode, referral, origin, feeCents, pricing, merch } = prepared;

  /**
   * A synthetic id where a Stripe Checkout Session id would be.
   *
   * Everything downstream treats this as the purchase's identity: the order id
   * is a hash of it, and `cartLines` finds the seat list by it. Random rather
   * than derived from the buyer, so two rehearsals with the same email address
   * are two orders — which is what a second run of the demo should look like on
   * the orders screen. The `demo_` prefix makes one obvious in Firestore.
   */
  const externalId = `demo_${randomUUID().replace(/-/g, '')}`;

  /**
   * The total, added up here rather than taken from a payment processor.
   *
   * This is the one figure the demo has to compute for itself, and it is the
   * sum of the same `priceCents` values `startCheckout` puts on the Stripe line
   * items. No tax and no discount: Stripe Tax is what produces those, and
   * inventing a plausible tax line would put a number on the dashboard that
   * nothing could reconcile.
   */
  const subtotalCents = pricing.seats.reduce((sum, seat) => sum + seat.chargedCents, 0);
  const merchCents = merchTotalCents(merch);
  const amountCents = subtotalCents + feeCents + merchCents;

  /**
   * The seat list, written before fulfilment for the same reason the Stripe
   * path writes it before the redirect: `fulfilOrder` reads it back to register
   * seats two and three, and `fulfilPurchase` clobbers `items` on the way past.
   *
   * Refuses rather than degrades, exactly as the real path does — a rehearsal
   * that silently registered one of three attendees would demo a bug.
   */
  if (seats.length > 1) {
    const cartSeats: CartSeat[] = seats.map((seat, i) => {
      const tier = tiers.get(seat.tierId)!;
      const price = pricing.seats[i];
      return {
        name: seat.name,
        email: seat.email,
        ticketType: tier.name,
        ticketTypeId: tier.id,
        priceCents: price.chargedCents,
        ...(price.discountCents > 0 ? { listPriceCents: price.listCents, groupDiscountCents: price.discountCents } : {}),
      };
    });

    try {
      await recordCartOrder({
        sessionId: externalId,
        buyerEmail: email,
        buyerName: name,
        seats: cartSeats,
        currency: primary.currency,
        campaignCode,
        channel: 'demo',
        feeCents,
        merch,
      });
    } catch (err) {
      console.error('[demo-checkout] could not record the seat list for', externalId, err);
      return { error: 'We could not save the attendee list, so nothing was registered.' };
    }
  }

  /**
   * The same fulfilment the webhook runs — registration, order, account,
   * entitlements, sold counter, receipt. Not a reduced copy of it: running the
   * real one is the entire point.
   */
  let registrationId: string;
  try {
    const outcome = await fulfilOrder({
      externalId,
      email,
      name,
      buyerName: name,
      ticketType: primary.name,
      tierId: primary.id,
      amountCents,
      currency: primary.currency,
      subtotalCents: subtotalCents + merchCents,
      taxCents: 0,
      discountCents: 0,
      campaignCode,
      referralCode: referral.referralCode,
      utm: referral.utm,
      answersRef,
      channel: 'demo',
      origin,
      merch,
    });
    registrationId = outcome.registrationId;
    console.info('[demo-checkout] fulfilled', externalId, outcome);
  } catch (err) {
    // Unlike the webhook, there is a person waiting on this one, so the failure
    // is worth showing them rather than only logging it.
    console.error('[demo-checkout] fulfilment failed for', externalId, err);
    return { error: 'The demo purchase could not be completed. See the server log.' };
  }

  // Outside the try: `redirect` signals by throwing, and catching it here would
  // turn every successful demo purchase into the error branch above.
  redirect(`/order/${mintOrderToken({ rid: registrationId })}`);
}
