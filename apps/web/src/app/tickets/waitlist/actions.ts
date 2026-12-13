'use server';

import { headers } from 'next/headers';
import { joinWaitlist } from '@kgc/scripts/src/lib/waitlist';
import { cleanTransferee } from '@kgc/scripts/src/lib/ticket-transfer-core';
import { tierById } from '@/lib/catalogue';
import { checkoutCallerIp, checkoutStartAllowed } from '@/lib/checkout-limit';
import { ticketSalesOpen } from '@/lib/data';
import { recordError } from '@/lib/errors';
import { db } from '@/lib/firestore';
import { registrationPolicy } from '@/lib/registration-policy';

export interface WaitlistState {
  ok?: boolean;
  already?: boolean;
  error?: string;
}

/**
 * Join the waitlist for a sold-out ticket (T567). A public endpoint, so it
 * checks everything again: the waitlist is on, the tier exists, is listed and
 * really is sold out, and the caller has not flooded it (the checkout limiter,
 * in its own slots). Joining twice is one row and one email.
 */
export async function joinWaitlistAction(_prev: WaitlistState, form: FormData): Promise<WaitlistState> {
  if (!(await ticketSalesOpen())) return { error: 'Ticket sales are not open yet.' };
  if (!(await registrationPolicy()).waitlistEnabled) return { error: 'The waitlist is not open.' };

  const tier = await tierById(String(form.get('tier') ?? ''));
  if (!tier || tier.unavailableReason === 'Not on public sale') return { error: 'Choose a ticket.' };
  if (tier.onSale) return { error: `${tier.name} is on sale. You can buy it now.` };
  if (tier.unavailableReason !== 'Sold out') return { error: `${tier.name} is not sold out, so it has no waitlist.` };

  // The same name and address rules as a transfer; no address to differ from.
  const who = cleanTransferee({ name: form.get('name'), email: form.get('email') }, '');
  if (!who.ok) return { error: who.reason === 'name' ? 'Enter your full name.' : 'Enter a valid email address.' };

  if (!(await checkoutStartAllowed(checkoutCallerIp(await headers()), Date.now(), 'joinWaitlist'))) {
    return { error: 'Too many requests from this connection. Wait a few minutes and try again.' };
  }

  try {
    const result = await joinWaitlist(db(), { tierId: tier.id, tierName: tier.name, email: who.email, name: who.name });
    if (!result.ok) return { error: 'This address has already bought this ticket from the waitlist.' };
    return { ok: true, already: result.already };
  } catch (err) {
    await recordError('waitlist.join', err);
    return { error: 'We could not add you to the waitlist. Try again in a minute.' };
  }
}
