'use client';

import Link from 'next/link';
import { INVOICE_PUBLIC } from '@/lib/invoice-public';
import { useActionState, useRef, useState, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import type { MerchItem, QuestionFieldDef } from '@kgc/shared';
import { MerchPicker } from '@/components/merch-picker';
import { SITE } from '@/lib/site';
import { bundleFor, formatPrice, type AddOn, type Tier, type TicketId } from '@/lib/tickets';
import { completeDemoCheckout, startCheckout, type CheckoutState } from './actions';
import { Questions } from './questions';
import { GROUP_RATE_MIN_SEATS, GROUP_RATE_PERCENT, MAX_EMAIL, MAX_NAME, MAX_SEATS, priceSeats } from './seats-core';

/**
 * The purchase step: an order summary and the form that pays for it.
 *
 * ── What this collects, and what it refuses to ──────────────────────────────
 *
 * A name, an email and a tier id — nothing else, and in particular no price and
 * no card details. The price is looked up server-side from the tier id (see
 * `actions.ts`), and card details are collected by Stripe on their own domain.
 *
 * The email matters more than it looks: it is the join key. `registrationId` is
 * derived from it, and the attendee later signs into the mobile app with the
 * same address to claim the ticket. That is why the label says so.
 *
 * ── Why a quantity brings a form with it ────────────────────────────────────
 *
 * Because a registration is keyed by email address. Three seats on one address
 * are one registration and one badge, so "3" on its own would take three
 * payments and issue one ticket — which is why this used to be one seat per
 * purchase and why the fix is not a number input on its own.
 *
 * Choosing a quantity therefore reveals a name and an address per extra seat,
 * in the same three fields — `seatName`, `seatEmail`, `seatTier` — that
 * `/tickets/invoice` has always posted, read by the same parser. Each extra
 * seat keeps its own ticket picker, so a booth plus two extra passes is one
 * purchase rather than three; seats sharing a tier become one Stripe line item
 * with a real quantity.
 *
 * ⚠️ **The registration questions are asked once, of the buyer.** They are
 * stored on the buyer's registration and nowhere else; the other seats'
 * dietary and accessibility answers are collected by the organizer afterwards.
 * Asking three people three sets of questions on this form is a real
 * improvement and a separate one.
 *
 * ── Why the summary lives in here rather than beside it on the page ─────────
 *
 * What used to sit next to this form was an essay: a four-step explainer and a
 * five-question FAQ, several hundred words of static prose competing with the
 * one thing on the page that takes money. Both of those are useful and neither
 * belongs at the moment of paying, so they moved — the steps to a strip above
 * this section, the questions to a band below it.
 *
 * What replaces them has to be the *order*, and an order summary cannot be a
 * server component: it changes when the buyer changes the tier picker, which is
 * a `useState` in this file. So the summary is a sibling of the `<form>` inside
 * one client component, and `page.tsx` drops the pair in as a unit.
 */
/**
 * One extra attendee on the buyer's card. `key` is React's, not the server's —
 * nothing is posted under it.
 */
interface ExtraSeat {
  key: number;
  name: string;
  email: string;
  tierId: TicketId;
  /** The add-ons this seat ticked. Any its tier does not offer are ignored. */
  addOns: TicketId[];
}

export function CheckoutForm({
  tiers,
  initialTier,
  tierLocked = false,
  stripeReady,
  demoReady = false,
  questions = [],
  titleAs = 'h2',
  buyerFeePercent,
  termsPublished = false,
  merch = [],
  waitlistToken,
}: {
  /** A waitlist offer link's token (T567), posted back so checkout can sell the held seat. */
  waitlistToken?: string;
  /** Merch items on sale, or none (T380). Empty hides the section. */
  merch?: MerchItem[];
  /** Name the terms in the consent line. Off until they are approved; see `lib/terms-core.ts`. */
  termsPublished?: boolean;
  /**
   * The catalogue, passed in rather than imported.
   *
   * Tiers live in Firestore now, and this is a client component — it has no
   * Admin SDK and must not gain one. Props are the boundary that keeps a
   * service-account credential out of a browser chunk.
   */
  tiers: Tier[];
  initialTier: TicketId;
  /**
   * The buyer arrived by pressing one ticket's button, so that is the ticket.
   * The picker is replaced by a line naming it, with a way back to choose
   * another.
   */
  tierLocked?: boolean;
  /**
   * Whether `STRIPE_SECRET_KEY` is set on the server, passed down because
   * `stripeEnabled()` is `server-only` and this component runs in the browser.
   *
   * False means the site cannot sell: `startCheckout` refuses before it reads a
   * tier. The form says so up front and disables its own button rather than
   * letting somebody fill four fields to earn an error.
   */
  stripeReady: boolean;
  /**
   * Whether this request may skip payment — true only on a localhost dev
   * server, decided server-side by `demoCheckoutAllowed()` and passed down
   * because that function reads request headers and this runs in the browser.
   *
   * ⚠️ Not a security boundary. `completeDemoCheckout` re-checks it on the
   * server, because a prop is a thing the browser can lie about; this only
   * decides whether the button is drawn.
   */
  demoReady?: boolean;
  /**
   * The organizer's registration questions, or none.
   *
   * Passed as props like the tiers, and for the same reason: this is a client
   * component with no Admin SDK, and it must not gain one.
   */
  questions?: QuestionFieldDef[];
  /**
   * `h1` on `/tickets/checkout`, where "Register" is the page's own title, and
   * `h2` on the sponsor and exhibitor pages, which already have an `h1` above
   * this form. A page with no `h1` is one a screen reader cannot jump to the
   * top of, and the pre-publish gate refuses it.
   */
  titleAs?: 'h1' | 'h2';
  /**
   * The buyer fee, when an organizer has switched it on. Undefined means no
   * fee, which is the default. Display only: `startCheckout` works the fee out
   * again on the server.
   */
  buyerFeePercent?: number;
}) {
  const Title = titleAs;
  const [state, action] = useActionState<CheckoutState, FormData>(startCheckout, {});
  /**
   * The rehearsal button gets its own state because it is a second action on
   * the same form. `shown` picks whichever one last had something to say —
   * only one of them can be running, so the newer error is always the relevant
   * one, and the alternative was two error banners stacked on one form.
   */
  const [demoState, demoAction] = useActionState<CheckoutState, FormData>(
    completeDemoCheckout,
    {},
  );
  const shown: CheckoutState = demoState.error || demoState.fieldErrors ? demoState : state;
  const [tier, setTier] = useState<TicketId>(initialTier);
  // Controlled, not merely `defaultValue`: React resets an uncontrolled form
  // once its action settles, so a failed payment would blank the fields the
  // buyer just typed and make them do it again — at the exact moment they are
  // least inclined to.
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [addOns, setAddOns] = useState<TicketId[]>([]);
  /**
   * The extra seats, seat two onward. Seat one is the buyer, whose name and
   * address are the two fields above — kept out of this list because moving
   * them into it would rename the inputs the questions, the Stripe customer
   * record and every existing test all read.
   *
   * Controlled for the same reason the buyer's fields are: React resets an
   * uncontrolled form once its action settles, and re-typing three colleagues'
   * addresses after one validation error is the point at which somebody gives
   * up and emails us instead.
   */
  const [extras, setExtras] = useState<ExtraSeat[]>([]);
  /**
   * A key source, not a count. React needs a stable key per row, and the array
   * index is not one — lowering the quantity from four to two and raising it
   * again would reuse keys 2 and 3 for different rows and carry the old typing
   * into them. A ref rather than state because changing it must not re-render.
   */
  const nextKey = useRef(1);
  /*
   * ── There is no card box here, deliberately ────────────────────────────────
   *
   * Card number, expiry and CVC inputs used to sit between the questions and
   * the total. They were survivors of demo mode, kept at the owner's request,
   * and they collected nothing: no `name` attribute, so the browser never
   * serialised them into the FormData the server action receives, and nothing
   * read the state they were bound to. Removed on 2026-08-31 at the owner's
   * request.
   *
   * They were worse than decorative. A form that asks for a card number and
   * then hands the buyer to `checkout.stripe.com` to type it again reads as
   * either a bug or a phishing page, and a field that looks like it takes a PAN
   * is a field somebody eventually wires up — which is how a card number ends
   * up in a server log.
   *
   * The real card entry is hosted Stripe Checkout, after the button.
   * BUILD-PLAN 1.6 / D-2 is what would put card entry back on this page for
   * real: a Stripe Payment Element bound to a PaymentIntent, which needs a
   * publishable key this repo does not have. Anything short of that belongs
   * nowhere near this form.
   */
  // `?? tiers[0]` rather than a non-null assertion: the preselected id comes
  // from a query string, and a tier hidden in the dashboard between page load
  // and this render would otherwise crash the whole form.
  const selected = tiers.find((t) => t.id === tier) ?? tiers[0];

  /**
   * The running total, which is a courtesy and not the charge.
   *
   * `startCheckout` re-reads every price from Firestore by id and Stripe adds
   * tax and any promotion code on its own page, so this figure can be right and
   * still not be what lands on the card. It exists because a quantity control
   * with no total beside it is a control people are afraid to touch.
   */
  const tierOf = (id: TicketId) => tiers.find((t) => t.id === id);
  /** The ticked add-ons a tier actually offers, so a change of tier drops the rest. */
  const addOnsOf = (id: TicketId, ticked: readonly TicketId[]): AddOn[] =>
    (tierOf(id)?.addOns ?? []).filter((a) => ticked.includes(a.id));
  const priceOf = (id: TicketId, ticked: readonly TicketId[]) =>
    (tierOf(id)?.priceCents ?? 0) + addOnsOf(id, ticked).reduce((sum, a) => sum + a.priceCents, 0);
  /**
   * The id a seat posts. With add-ons ticked that is the bundle holding exactly
   * those add-ons, an ordinary hidden tier the server prices from its parts, so
   * the add-ons need no second field for the server to reconcile against the
   * first.
   */
  const postedTier = (id: TicketId, ticked: readonly TicketId[]) => {
    const t = tierOf(id);
    if (!t) return id;
    return bundleFor(t, addOnsOf(id, ticked).map((a) => a.id)) ?? id;
  };
  const quantity = extras.length + 1;
  /**
   * The group rate, shown before payment: 5 or more in-person seats take 10%
   * off each of them. The same `priceSeats` the server charges with, but fed
   * from the page's own copy of the catalogue, so it is a preview; the server
   * works it out again from Firestore and ignores anything posted.
   */
  const seatPricing = priceSeats([
    { ...tierOf(tier), priceCents: priceOf(tier, addOns) },
    ...extras.map((e) => ({ ...tierOf(e.tierId), priceCents: priceOf(e.tierId, e.addOns) })),
  ]);
  const groupDiscountCents = seatPricing.discountCents;
  const ticketCents = seatPricing.seats.reduce((sum, seat) => sum + seat.chargedCents, 0);
  const feeCents = buyerFeePercent ? Math.round((ticketCents * buyerFeePercent) / 100) : 0;
  // Merch is listed at its own price: no group rate, no buyer fee (T380).
  const [merchCents, setMerchCents] = useState(0);
  const totalCents = ticketCents + feeCents + merchCents;

  /**
   * Growing and shrinking the seat list from one number.
   *
   * Shrinking truncates rather than clearing, so a buyer who overshoots to five
   * and comes back to three keeps the three they had already typed. Growing
   * defaults each new seat to the tier the buyer chose, which is what "three of
   * these, please" means — and the per-seat picker is there for the case where
   * it is not.
   */
  function setQuantity(next: number) {
    const wanted = Math.max(1, Math.min(MAX_SEATS, next)) - 1;
    setExtras((prev) => {
      if (wanted <= prev.length) return prev.slice(0, wanted);
      const grown = [...prev];
      while (grown.length < wanted) {
        nextKey.current += 1;
        grown.push({ key: nextKey.current, name: '', email: '', tierId: tier, addOns });
      }
      return grown;
    });
  }

  const updateExtra = (key: number, patch: Partial<ExtraSeat>) =>
    setExtras((prev) => prev.map((e) => (e.key === key ? { ...e, ...patch } : e)));

  return (
    <div className="buy-layout">
      <OrderRail
        tier={selected}
        addOns={addOnsOf(selected.id, addOns)}
        quantity={quantity}
        totalCents={totalCents}
        groupDiscountCents={groupDiscountCents}
        feeCents={feeCents}
        buyerFeePercent={buyerFeePercent}
        merchCents={merchCents}
      />

      <form action={action} className="checkout ticket-form">
        <Title className="checkout-title">Register</Title>
        {waitlistToken ? <input type="hidden" name="waitlist" value={waitlistToken} /> : null}

        {shown.error && (
          <p className="notice bad" role="alert">
            {shown.error}
          </p>
        )}

        {/*
          Fail closed. This is the same refusal `startCheckout` returns if the
          form is posted anyway — stated here so it is read before the typing
          rather than after it. The variable name goes to the server log, not
          to the buyer.
        */}
        {/*
          And a way out. The round-one review's complaint about `/tickets/
          invoice` was that a page could say "not open yet" and then leave the
          reader with nowhere to go; the same sentence was doing the same thing
          here, above a form the buyer is about to fill in for nothing.
        */}
        {/*
          "Email us", not the address itself. This form is 299px wide in the
          exhibitor and sponsor pages' two-column band, and
          `contact@knowledgegraph.tech` has no break opportunity in it — spelled
          out here it ran 291px inside a 245px paragraph and pushed the whole
          document 14px wider than the window.
        */}
        {!stripeReady ? (
          <p className="notice">
            Ticket sales are not open yet.{' '}
            <a href={`mailto:${SITE.contactEmail}`}>Email us</a> and we will hold a place for you.
          </p>
        ) : null}

        {/*
          How many, and then who — in that order.

          This dropdown used to sit *below* the buyer's own name and email and
          above the extra seats, which put the one control that changes the
          form's length in the middle of the list it changes. Seat one was two
          loose fields above the dropdown, seats two onward were bordered cards
          below it, and nothing on the page said the first pair of fields was a
          seat at all — so buying three tickets read as a rendering fault.

          A `<select>` rather than a number input because the range is one to
          ten and every value has a consequence on the page below it — a spinner
          invites typing "25" and earning an error, and a free-text number is a
          field that arrives as "3 " or "three".
        */}
        <div className="field">
          <label htmlFor="quantity">How many tickets?</label>
          <select
            id="quantity"
            // No `name`: this is not posted. The seat rows below are the data,
            // and a quantity that could disagree with the number of rows is a
            // quantity the server would have to arbitrate.
            value={quantity}
            onChange={(e) => setQuantity(Number(e.target.value))}
          >
            {Array.from({ length: MAX_SEATS }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n === 1 ? '1 ticket' : `${n} tickets`}
              </option>
            ))}
          </select>
        </div>

        {/*
          Every seat in one list, the buyer's own included.

          `SeatCard` draws the box and the "Attendee n" heading only when there
          is more than one seat, so a single buyer sees exactly the fields they
          always saw and a buyer of three sees three identical cards rather than
          one loose pair of fields and two boxes below a dropdown.
        */}
        <div className="seats">
          <SeatCard label={quantity > 1 ? 'Attendee 1 · you' : null}>
            {/*
              The tier picker, which is seat one's ticket and only seat one's.

              A radio group rather than the `<select>` it used to be: four
              options, each carrying a price, chosen once and worth getting
              right. All four figures are visible without opening anything, a
              sold-out tier has somewhere to say so, and the "Choose All Access"
              links on the panels above land on something visibly selected
              rather than on a collapsed menu.

              Inside seat one's card because that is whose ticket it is. Still
              one `name="tier"` posting one id — extra seats post their own
              `seatTier`, and the server is still the only thing that turns any
              of those ids into money.
            */}
            {tierLocked && selected.onSale ? (
              <div className="tier-chosen">
                <input type="hidden" name="tier" value={postedTier(selected.id, addOns)} />
                <span className="tier-chosen-label">Ticket</span>
                <strong>{selected.name}</strong>
                <span>
                  {selected.phase ? `${selected.phase} ` : ''}
                  {formatPrice(selected.priceCents, selected.currency)}
                </span>
                <Link href="/tickets">Change</Link>
              </div>
            ) : (
            <fieldset className="tier-choice">
              <legend>Ticket</legend>
              <input type="hidden" name="tier" value={postedTier(tier, addOns)} />
              {tiers.map((t) => (
                <label
                  key={t.id}
                  className={`tier-option${t.id === tier ? ' is-selected' : ''}${
                    t.onSale ? '' : ' is-unavailable'
                  }`}
                >
                  <input
                    type="radio"
                    name="tierChoice"
                    value={t.id}
                    checked={t.id === tier}
                    disabled={!t.onSale}
                    onChange={() => setTier(t.id)}
                  />
                  <span className="tier-option-name">{t.name}</span>
                  <span className="tier-option-price">
                    {t.onSale
                      ? formatPrice(t.priceCents, t.currency)
                      : (t.unavailableReason ?? 'Unavailable')}
                  </span>
                </label>
              ))}
            </fieldset>
            )}

            <AddOnChoice tier={selected} ticked={addOns} onChange={setAddOns} id="addOn" />

            <div className="field">
              <label htmlFor="name">Attendee name</label>
              <input
                id="name"
                name="name"
                autoComplete="name"
                required
                maxLength={MAX_NAME}
                placeholder="Ada Nakamura"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <p className="hint">Printed on the badge.</p>
            </div>

            <div className="field">
              <label htmlFor="email">Email address</label>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                required
                maxLength={MAX_EMAIL}
                placeholder="you@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <p className="hint">
                The address they will sign into the KGC app with. Alternates can be added later.
              </p>
            </div>
          </SeatCard>

          {/*
            One card per extra attendee, in the same shape as `/tickets/invoice`.

            Deliberately identical, down to the field names, because the two
            forms post to the same parser. A second layout for the same three
            fields is a second thing to keep in step with the first.
          */}
          {extras.map((seat, i) => (
            <SeatCard key={seat.key} label={`Attendee ${i + 2}`}>
              {/*
                Ticket first, then who — the same order as seat one's card
                above, which leads with the tier picker. A card that asked for a
                name, an address and *then* the ticket beside a card that asked
                for the ticket first read as two different forms stacked.

                Per seat rather than one tier for the whole purchase, because the
                mixed cart is the case that used to need three separate
                checkouts: a booth and two extra passes, or a colleague on the
                cheaper ticket.
              */}
              <div className="field">
                <label htmlFor={`seatTier-${seat.key}`}>Ticket</label>
                <input type="hidden" name="seatTier" value={postedTier(seat.tierId, seat.addOns)} />
                <select
                  id={`seatTier-${seat.key}`}
                  value={seat.tierId}
                  onChange={(e) => updateExtra(seat.key, { tierId: e.target.value })}
                >
                  {tiers.map((t) => (
                    <option key={t.id} value={t.id} disabled={!t.onSale}>
                      {t.name} · {formatPrice(t.priceCents, t.currency)}
                      {t.onSale ? '' : ` (${t.unavailableReason ?? 'unavailable'})`}
                    </option>
                  ))}
                </select>
              </div>

              <AddOnChoice
                tier={tierOf(seat.tierId)}
                ticked={seat.addOns}
                onChange={(next) => updateExtra(seat.key, { addOns: next })}
                id={`seatAddOn-${seat.key}`}
              />

              <div className="field">
                <label htmlFor={`seatName-${seat.key}`}>Full name</label>
                <input
                  id={`seatName-${seat.key}`}
                  name="seatName"
                  required
                  maxLength={MAX_NAME}
                  placeholder="Ada Nakamura"
                  value={seat.name}
                  onChange={(e) => updateExtra(seat.key, { name: e.target.value })}
                />
              </div>

              <div className="field">
                <label htmlFor={`seatEmail-${seat.key}`}>Email address</label>
                <input
                  id={`seatEmail-${seat.key}`}
                  name="seatEmail"
                  type="email"
                  required
                  maxLength={MAX_EMAIL}
                  placeholder="ada@company.com"
                  value={seat.email}
                  onChange={(e) => updateExtra(seat.key, { email: e.target.value })}
                />
                {/*
                  Said on the field people get wrong: a shared inbox looks like a
                  reasonable answer right up until three badges collapse into one
                  registration.
                */}
                <p className="hint">Their own address, not a shared inbox.</p>
              </div>
            </SeatCard>
          ))}
        </div>

        {/*
          The organizer's questions, between the buyer's details and the total.
          Above the price rather than below it, because a question appearing after
          somebody has read the amount reads as a hurdle placed in front of paying.
        */}
        <Questions fields={questions} ticketTypeId={tier} errors={shown.fieldErrors} />

        <MerchPicker items={merch} onTotalChange={setMerchCents} compact />

        {groupDiscountCents > 0 && (
          <div className="summary summary-fee">
            <span>
              Group discount ({GROUP_RATE_MIN_SEATS}+ in-person tickets): −{GROUP_RATE_PERCENT}%
            </span>
            <span style={{ whiteSpace: 'nowrap' }}>−{formatPrice(groupDiscountCents, selected.currency)}</span>
          </div>
        )}
        {feeCents > 0 && (
          <div className="summary summary-fee">
            <span>Buyer fee ({buyerFeePercent}%)</span>
            <span>{formatPrice(feeCents, selected.currency)}</span>
          </div>
        )}
        {merchCents > 0 && (
          <div className="summary summary-fee summary-merch">
            <span>Merch, picked up at the conference</span>
            <span>{formatPrice(merchCents, selected.currency)}</span>
          </div>
        )}
        <div className="summary">
          <span>
            {/* "Total" once merch is in it: the ticket's name over a sum that includes socks misleads (T386). */}
            {merchCents > 0
              ? 'Total'
              : quantity === 1
                ? railName(selected, addOnsOf(selected.id, addOns))
                : `${quantity} tickets`}
          </span>
          <span>{formatPrice(totalCents, selected.currency)}</span>
        </div>

        {/*
          Above the button, not under it.

          This is the sentence a buyer is agreeing to by pressing pay, so it has
          to be readable before the press rather than after it. It is a
          statement rather than a tick box because nothing here is optional: a
          ticket cannot be issued without holding the name and the address, and
          a checkbox that must be ticked to continue asks for consent that is
          not real. The two policies it names are linked, because a policy
          somebody is told they agreed to and cannot open is not one they read.
        */}
        {termsPublished ? (
          <p className="hint" style={{ marginBottom: 12 }}>
            By registering you agree to the <Link href="/terms">terms</Link> and the{' '}
            <Link href="/code-of-conduct">code of conduct</Link>, and to how your details are
            handled, set out in the <Link href="/privacy">privacy notice</Link>. You can ask for a
            copy of your data or have it deleted at any time.
          </p>
        ) : (
          <p className="hint" style={{ marginBottom: 12 }}>
            By registering you agree to the{' '}
            <Link href="/code-of-conduct">code of conduct</Link> and to how your details are handled,
            set out in the <Link href="/privacy">privacy notice</Link>. You can ask for a copy of
            your data or have it deleted at any time.
          </p>
        )}

        <SubmitButton stripeReady={stripeReady} price={formatPrice(totalCents, selected.currency)} />

        {/*
          The rehearsal button, drawn only on a localhost dev server.

          Inside the same `<form>` and posting through `formAction`, so it sends
          the *identical* fields the pay button sends — every seat, every
          question, the tier. A separate form would have been a second thing to
          keep in step with this one, and the first demo after they diverged
          would be the one that fails.
        */}
        {demoReady && (
          <DemoButton action={demoAction} price={formatPrice(totalCents, selected.currency)} />
        )}

        {stripeReady && (
          <p className="hint" style={{ marginTop: 12 }}>
            You pay on Stripe. Card details never touch this site.
          </p>
        )}
      </form>
    </div>
  );
}

/** "Main Conference + Workshops" once the add-on is ticked. */
function railName(tier: Tier, addOns: AddOn[] = []): string {
  return [tier.name, ...addOns.map((a) => a.name)].join(' + ');
}

/**
 * The add-on tick boxes, under the ticket they belong to.
 *
 * Drawn only when the seat's tier offers any, so a Virtual seat never shows a
 * workshop option it cannot take. Tick boxes rather than more radio buttons,
 * because an add-on is sold with Main Conference and never instead of it.
 *
 * A box is disabled when ticking or unticking it would leave a combination no
 * bundle sells. With every combination on sale that never happens; it is what
 * stops the form posting a mix the server would price as the base ticket alone.
 */
function AddOnChoice({
  tier,
  ticked,
  onChange,
  id,
}: {
  tier: Tier | undefined;
  ticked: readonly TicketId[];
  onChange: (next: TicketId[]) => void;
  id: string;
}) {
  const offered = tier?.onSale ? (tier.addOns ?? []) : [];
  if (!tier || offered.length === 0) return null;
  const current = offered.filter((a) => ticked.includes(a.id)).map((a) => a.id);
  return (
    <div className="addon-choices">
      {offered.map((addOn) => {
        const on = current.includes(addOn.id);
        const next = on ? current.filter((x) => x !== addOn.id) : [...current, addOn.id];
        const reachable = bundleFor(tier, next) !== undefined;
        const boxId = `${id}-${addOn.id}`;
        return (
          <label className="addon-choice" htmlFor={boxId} key={addOn.id}>
            <input
              id={boxId}
              type="checkbox"
              checked={on}
              disabled={!reachable}
              onChange={() => onChange(next)}
            />
            <span className="addon-choice-text">
              <span className="addon-choice-name">Add {addOn.name}</span>
              {addOn.tagline ? (
                <span className="addon-choice-tagline">{addOn.tagline}</span>
              ) : null}
            </span>
            <span className="addon-choice-price">+{formatPrice(addOn.priceCents, tier.currency)}</span>
          </label>
        );
      })}
    </div>
  );
}

/**
 * One seat's fields, boxed and numbered — but only when there is more than one.
 *
 * The box is what makes a three-ticket purchase read as three tickets. Without
 * it the buyer's own name and email were bare fields and every other attendee
 * was a bordered card, so the form looked like one thing followed by a list of
 * a different thing.
 *
 * `label === null` renders the children with no wrapper at all rather than an
 * unstyled `<div>`: a single buyer should see the form exactly as it has always
 * looked, and a border drawn around one lone pair of fields is chrome that
 * explains nothing. Toggling the label remounts the children, which is safe —
 * every value in here is controlled state held above this component, and the
 * only control that can change the quantity is the dropdown, not a field
 * somebody is mid-way through typing into.
 */
function SeatCard({ label, children }: { label: string | null; children: ReactNode }) {
  if (label === null) return <>{children}</>;
  return (
    <section className="seat-card">
      <h3 className="seat-card-title">{label}</h3>
      {children}
    </section>
  );
}

/**
 * What is being bought, restated beside the form that buys it.
 *
 * It updates with the tier picker, which is the reason it is here and not on
 * the server: a summary that disagrees with the radio button two inches to its
 * right is worse than no summary. Everything in it is derived from the tier —
 * there is no second source of truth for a price on this page, and the figure
 * shown is still not the figure charged (`actions.ts` re-reads it from
 * Firestore by id).
 */
function OrderRail({
  tier,
  addOns,
  quantity,
  totalCents,
  groupDiscountCents,
  feeCents,
  buyerFeePercent,
  merchCents = 0,
}: {
  /** Merch in the total, or 0. */
  merchCents?: number;
  /** What the group rate took off, or 0. */
  groupDiscountCents: number;
  tier: Tier;
  /** The add-ons the buyer ticked on their own seat. */
  addOns: AddOn[];
  /** The buyer fee in the total, or 0. */
  feeCents: number;
  buyerFeePercent?: number;
  /** Seats on this purchase, the buyer included. */
  quantity: number;
  /**
   * The whole cart, not `tier.priceCents × quantity` — extra seats can be on
   * different tiers, and a rail that multiplied one price would quietly
   * disagree with the button two inches below it.
   */
  totalCents: number;
}) {
  return (
    <aside className="order-rail" aria-label="Your order">
      <div className="rail-card">
        <p className="rail-eyebrow">Your order</p>
        <h2 className="rail-tier">{railName(tier, addOns)}</h2>
        {tier.tagline ? <p className="rail-tagline">{tier.tagline}</p> : null}
        {quantity > 1 ? (
          /*
            Named rather than implied. The rail describes the buyer's own tier —
            what it covers, what it costs — and on a mixed cart that is one seat
            out of several. Saying so is cheaper than a rail that silently
            describes a third of the purchase.
          */
          <p className="rail-tagline">
            Plus {quantity - 1} more {quantity - 1 === 1 ? 'attendee' : 'attendees'} on this
            purchase. Each seat&rsquo;s own ticket is chosen in the form.
          </p>
        ) : null}

        {tier.includes.length > 0 && (
          <>
            <p className="rail-heading">What it covers</p>
            <ul className="rail-list">
              {tier.includes.map((line) => (
                <li key={line}>{line}</li>
              ))}
              {addOns.map((a) => (a.tagline ? <li key={a.id}>{a.tagline}</li> : null))}
            </ul>
          </>
        )}

        <div className="rail-total">
          <span>Total</span>
          <span className="rail-amount">{formatPrice(totalCents, tier.currency)}</span>
        </div>
        <p className="rail-note">
          {quantity === 1 ? 'One ticket' : `${quantity} tickets`}, in{' '}
          {tier.currency.toUpperCase()}.
          {groupDiscountCents > 0
            ? ` Group discount of ${formatPrice(groupDiscountCents, tier.currency)} included: ${GROUP_RATE_PERCENT}% off each in-person ticket.`
            : ''}
          {feeCents > 0
            ? ` Includes a ${buyerFeePercent}% buyer fee of ${formatPrice(feeCents, tier.currency)}.`
            : ''}
          {merchCents > 0 ? ` Includes ${formatPrice(merchCents, tier.currency)} of merch, picked up at the conference.` : ''}{' '}
          Sales tax, where it applies, is added at payment.
        </p>
      </div>

      {/*
        Two lines and the invoice row.

        Each answers a question that otherwise stops a purchase dead: where the
        card number goes, whether the name can change, and whether a company that
        cannot pay by card has any route at all. The invoice link in particular
        used to be the last paragraph of a long FAQ — a company that cannot find
        it does not email to ask, it quietly does not come, which is the
        expensive failure this whole flow exists to prevent.
      */}
      <ul className="rail-trust">
        <li>
          <span className="rail-lock" aria-hidden="true">
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none">
              <rect x="3" y="7" width="10" height="7" rx="1.6" fill="currentColor" />
              <path
                d="M5.4 7V5.1a2.6 2.6 0 0 1 5.2 0V7"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </span>
          Card details are handled by Stripe and never touch this site.
        </li>
        <li>Names can be changed until April 26, 2027, a week before the conference.</li>
      </ul>

      {/* Its own row rather than a third line of small print (T147). */}
      {INVOICE_PUBLIC && (
        <p className="rail-invoice">
          <span>Need a PO number?</span>
          <Link href="/tickets/invoice">Pay by invoice</Link>
        </p>
      )}
    </aside>
  );
}

/**
 * Split out because `useFormStatus` only reports the status of the form it is
 * rendered *inside*; called from the same component as `<form>` it always
 * returns `pending: false`. The redirect to Stripe takes a moment, and a
 * button that does not visibly change is a button people click twice.
 */
/**
 * Skip the payment and issue the ticket anyway — localhost only.
 *
 * Deliberately styled as a secondary button and labelled with what it actually
 * does. A demo affordance that looks like the primary action is one somebody
 * clicks by mistake while presenting, and "Skip payment" is the only honest
 * name for it.
 *
 * `formAction` rather than its own form: it posts the fields the pay button
 * posts. `useFormStatus` reads the enclosing form's pending state, so this
 * disables while the Stripe button is mid-redirect too — which is correct, as
 * both are one purchase and neither should be startable twice.
 */
function DemoButton({
  action,
  price,
}: {
  action: (formData: FormData) => void;
  price: string;
}) {
  const { pending } = useFormStatus();
  return (
    <>
      <button
        type="submit"
        formAction={action}
        className="btn btn-secondary btn-block"
        style={{ marginTop: 10 }}
        disabled={pending}
      >
        {pending ? 'Working…' : `Skip payment and register (demo)`}
      </button>
      {/*
        No file path here. This block cannot render off localhost, but it is
        still copy on a page that takes money, and naming a maintenance script
        on it is the same defect the audit found on a dozen dashboard screens.
        Anyone who needs the undo already knows where it lives.
      */}
      <p className="hint" style={{ marginTop: 8 }}>
        Localhost only. Issues a real ticket for {price} without charging: registration, order,
        app account, entitlements, sold count and confirmation email, exactly as a paid purchase
        does. The order is marked <code>demo</code> so it can be undone.
      </p>
    </>
  );
}

function SubmitButton({ stripeReady, price }: { stripeReady: boolean; price: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      className="btn btn-primary btn-block"
      // Disabled rather than hidden: the button is the thing that explains what
      // the page is for, and a checkout with no pay button reads as a broken
      // render rather than as an unconfigured deployment.
      disabled={pending || !stripeReady}
    >
      {/*
        One label, whatever the state.

        The button used to read "Payments open soon" while the notice at the top
        of this form said "Ticket sales are not open yet" — the same fact stated
        twice, four inches apart, in two different sets of words. The notice
        keeps it, because it is read before the typing rather than after it and
        because it carries the way out; the button goes back to naming its own
        action. Nothing here is hard coded: `stripeReady` still greys the button
        out and still draws the notice, and both clear themselves the moment a
        key is set.
      */}
      {pending ? 'Redirecting…' : `Pay ${price} with Stripe`}
    </button>
  );
}
