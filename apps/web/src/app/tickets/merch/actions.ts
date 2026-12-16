'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { EVENT_ID, metadataProblem } from '@kgc/shared';
import { CHECKOUT_SOURCE } from '@/lib/checkout-source';
import { checkoutCallerIp, checkoutStartAllowed } from '@/lib/checkout-limit';
import { checkoutExpiresAt } from '@/lib/checkout-expiry';
import { activeMerch } from '@/lib/merch';
import {
  MERCH_SAVE_FAILED,
  merchFromForm,
  merchLineItem,
  merchMetadata,
  merchProductIds,
  merchSummary,
  recordMerchCart,
} from '@/lib/merch-checkout';
import { requestMerchLink } from '@/lib/merch-link';
import type { MerchLinkState } from '@/lib/merch-link-core';
import { promoCandidates, promoUsedByHolder } from '@/lib/merch-promo';
import { checkMerchPromo, typedPromoCode, MERCH_PROMO_SPENT, type MerchPromoCheck } from '@/lib/merch-promo-core';
import { readOrderToken } from '@/lib/order-token';
import { getRegistration } from '@/lib/registrations';
import { SITE } from '@/lib/site';
import { siteOrigin, stripe, stripeEnabled } from '@/lib/stripe';

export interface MerchCheckoutState {
  error?: string;
}

/**
 * Merch on its own, for somebody who already holds a ticket (T380).
 *
 * Tied to the ticket by the `/order/{token}` capability token the holder's
 * confirmation carries, so only a ticket holder can reach Stripe from here and
 * the order lands against their registration. The session is marked
 * `kind: merch` with no `tier`, which is what keeps the webhook from ever
 * reading it as a ticket.
 *
 * Promo codes (T582): only this event's merch codes, typed in the page's own
 * field and checked here (`merch-promo-core.ts`), never Stripe's open code
 * box, which would also take a code made for every ticket.
 */
export async function startMerchCheckout(_prev: MerchCheckoutState, form: FormData): Promise<MerchCheckoutState> {
  if (!stripeEnabled()) return { error: 'Merch is not on sale yet. Nothing was charged.' };

  const token = String(form.get('t') ?? '');
  const payload = readOrderToken(token);
  const reg = payload ? await getRegistration(payload.rid) : null;
  if (!reg || (reg.status && reg.status !== 'active')) {
    return { error: 'Open this page from the link in your ticket confirmation. Nothing was charged.' };
  }

  if (!(await checkoutStartAllowed(checkoutCallerIp(await headers())))) {
    return { error: 'Too many checkouts started from this connection. Wait a few minutes and try again. Nothing was charged.' };
  }

  const items = await activeMerch();
  if (items.length === 0) return { error: 'Merch is not on sale right now. Nothing was charged.' };
  const merch = await merchFromForm(form, items[0]!.currency);
  if (!Array.isArray(merch)) return merch;
  if (merch.length === 0) return { error: 'Choose at least one item.' };

  const h = await headers();
  const origin = siteOrigin(h.get('host'), h.get('x-forwarded-proto'));
  const currency = items[0]!.currency;

  // A promo code, when one was typed: this event's merch codes only.
  const typed = typedPromoCode(form.get('promo'));
  let promo: Extract<MerchPromoCheck, { ok: true }> | null = null;
  if (typed) {
    let check: MerchPromoCheck;
    try {
      const [candidates, alreadyUsed] = await Promise.all([
        promoCandidates(typed),
        promoUsedByHolder(reg.registrationId, reg.email, typed),
      ]);
      check = checkMerchPromo({ typed, candidates, merch, items, eventId: EVENT_ID, nowMs: Date.now(), alreadyUsed });
    } catch (err) {
      console.error('[merch] could not check a promo code', err);
      return { error: 'We could not check that code just now. Nothing was charged. Please try again.' };
    }
    if (!check.ok) return { error: check.error };
    promo = check;
  }
  const products = merchProductIds(items);

  let merchRef: string;
  try {
    merchRef = await recordMerchCart(merch);
  } catch (err) {
    console.error('[merch] could not save the merch cart', err);
    return { error: MERCH_SAVE_FAILED };
  }
  const metadata = {
    source: CHECKOUT_SOURCE,
    kind: 'merch',
    holder: reg.registrationId,
    // Stripe caps a value at 500 characters; a name is far shorter, but never trusted to be.
    name: (reg.name ?? '').slice(0, 200),
    ...merchMetadata(merchRef, merch),
    // Which item the code gives away, for the order's lines (`merchAsCharged`).
    ...(promo ? { promoCode: promo.code, promoItem: promo.itemId } : {}),
  };
  const problem = metadataProblem(metadata);
  if (problem) {
    console.error('[merch] metadata would be refused by Stripe:', problem);
    return { error: `The payment processor would not accept this order. Nothing was charged. Email ${SITE.contactEmail}.` };
  }

  let url: string | null;
  try {
    let methods: ('card' | 'link')[] = ['card', 'link'];
    let useProducts = true;
    const create = () =>
      stripe().checkout.sessions.create({
        mode: 'payment',
        customer_email: reg.email,
        payment_method_types: methods,
        expires_at: checkoutExpiresAt(new Date()),
        line_items: merch.map((line) =>
          merchLineItem(line, currency, useProducts ? products.get(line.itemId) : undefined),
        ),
        automatic_tax: { enabled: true },
        // The checked code, attached here. Stripe's own code box stays off.
        ...(promo ? { discounts: [{ promotion_code: promo.promoId }] } : { allow_promotion_codes: false }),
        billing_address_collection: 'required',
        custom_text: { submit: { message: merchSummary(merch) } },
        metadata,
        success_url: `${origin}/checkout/return?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/tickets/merch?t=${encodeURIComponent(token)}&cancelled=1`,
      });
    const session = await create()
      .catch((err: { type?: string; param?: string }) => {
        // Link not switched on for the account: card alone, as the ticket checkout does.
        if (err?.type !== 'StripeInvalidRequestError' || !err.param?.startsWith('payment_method_types')) throw err;
        methods = ['card'];
        return create();
      })
      .catch((err: { type?: string; param?: string }) => {
        /*
         * An item's product archived in Stripe's dashboard: sell it described
         * inline, as before products. Not when a code is attached, because
         * the code would then match nothing and the buyer would pay full
         * price for what they were told was free.
         */
        if (promo || products.size === 0 || err?.type !== 'StripeInvalidRequestError') throw err;
        if (!String(err.param ?? '').startsWith('line_items')) throw err;
        console.error('[merch] Stripe refused a merch product; retrying without products', err);
        useProducts = false;
        return create();
      });
    url = session.url;
  } catch (err) {
    console.error('[merch] Stripe session creation failed', err);
    // The code was spent or switched off between the check and the session.
    if (promo && String((err as { param?: string }).param ?? '').startsWith('discounts')) {
      return { error: MERCH_PROMO_SPENT };
    }
    if ((err as { type?: string }).type === 'StripeInvalidRequestError') {
      return { error: `The payment processor did not accept this order. Nothing was charged. Email ${SITE.contactEmail}.` };
    }
    return { error: 'We could not reach the payment processor. Nothing was charged. Please try again.' };
  }
  if (!url) return { error: 'Stripe did not return a checkout URL. Try again.' };
  redirect(url);
}

/**
 * "Find my ticket" (T582): email the holder of this address their own merch
 * link. The same answer whether or not the address holds a ticket; see
 * `merch-link-core.ts`.
 */
export async function findMyTicket(_prev: MerchLinkState, form: FormData): Promise<MerchLinkState> {
  const h = await headers();
  return requestMerchLink({
    email: form.get('email'),
    ip: checkoutCallerIp(h),
    origin: siteOrigin(h.get('host'), h.get('x-forwarded-proto')),
  });
}
