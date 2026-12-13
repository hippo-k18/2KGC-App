'use server';

import { redirect } from 'next/navigation';
import { transferTicket } from '@kgc/scripts/src/lib/ticket-transfer';
import { refusalMessage, transferWindow } from '@kgc/scripts/src/lib/ticket-transfer-core';
import { recordError, recordWarning } from '@/lib/errors';
import { adminAuth, db } from '@/lib/firestore';
import { kickHubspot } from '@/lib/hubspot-trigger';
import { readOrderToken } from '@/lib/order-token';
import { registrationPolicy } from '@/lib/registration-policy';

export interface TransferState {
  error?: string;
}

/**
 * The holder hands their ticket to someone else (T567).
 *
 * A server action is a public endpoint, so the token is verified again here
 * and the policy is read again: transfers on, the deadline not passed. The
 * holder's own transfer also refuses a ticket already used at the door. The
 * move itself is `transferTicket`, the same code the dashboard's transfer
 * runs. Stripe is not touched: the order stays as it was paid.
 *
 * On success the page reloads on the same token, which now shows the old
 * ticket as transferred.
 */
export async function transferTicketAction(_prev: TransferState, form: FormData): Promise<TransferState> {
  const token = String(form.get('token') ?? '');
  const payload = readOrderToken(token);
  if (!payload) return { error: 'This ticket link is not valid any more. Email us and we can help.' };

  const policy = await registrationPolicy();
  const window = transferWindow(policy, new Date());
  if (!window.open) return { error: refusalMessage(window.reason, policy.transferDeadline) };

  if (form.get('confirm') !== 'on') return { error: 'Tick the box to confirm your ticket will stop working.' };

  let result;
  try {
    result = await transferTicket(db(), adminAuth(), {
      fromId: payload.rid,
      to: { name: String(form.get('name') ?? ''), email: String(form.get('email') ?? '') },
      via: 'attendee',
      actor: 'ticket holder',
      refuseCheckedIn: true,
    });
  } catch (err) {
    await recordError('attendee.transfer', err, { path: 'registrations', id: payload.rid });
    return { error: 'The transfer did not go through. Nothing changed. Try again in a minute.' };
  }
  if (!result.ok) {
    if (result.reason === 'not-found') return { error: 'This ticket could not be found. Email us and we can help.' };
    return { error: refusalMessage(result.reason) };
  }

  // Into the dashboard's feed, like every other change the website makes on its own.
  await recordWarning(
    'attendee.transfer',
    { by: 'holder', from: result.from.email, to: result.toId, ticketType: result.ticketType, mail: result.mail },
    { path: 'registrations', id: payload.rid },
  );
  await kickHubspot([payload.rid, result.toId], 'change');

  redirect(`/order/${encodeURIComponent(token)}`);
}
