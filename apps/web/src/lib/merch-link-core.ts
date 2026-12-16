/**
 * "Find my ticket" on the merch page (T582), as a pure decision so it can be
 * tested without Firestore or mail.
 *
 * Somebody opens `/tickets/merch` without the link from their confirmation,
 * types the address they bought with, and, if that address holds a ticket,
 * gets an email with their own merch link. Nothing about the answer on the
 * page depends on whether the address holds a ticket:
 *
 *   - the page says the same sentence for a ticket, no ticket, and an address
 *     that has asked too often (that one is quietly not mailed);
 *   - the lookup and the send run after the response (`defer`), so the time
 *     the page takes says nothing either.
 *
 * The only other answers are a malformed address and too many requests from
 * one connection, neither of which says anything about somebody else's ticket.
 * The same rule as the app's "email me a code" endpoint.
 */

export const MERCH_LINK_SENT =
  'If that address has a ticket, we have emailed it a link to your merch page. It can take a minute or two. Check your spam folder too.';
export const MERCH_LINK_BAD_EMAIL = 'Enter the email address you bought your ticket with.';
export const MERCH_LINK_TOO_MANY = 'Too many requests from this connection. Try again in an hour.';

export interface MerchLinkState {
  sent?: boolean;
  message?: string;
  error?: string;
}

export interface MerchLinkTicket {
  registrationId: string;
  email: string;
  name: string;
}

export interface MerchLinkDeps {
  /** Count one request from this connection; false when it has asked too often. */
  ipAllowed(ip: string | undefined): Promise<boolean>;
  /** Count one request for this address; false when it has asked too often. */
  emailAllowed(email: string): Promise<boolean>;
  /** The active ticket held by this address, or null. */
  findTicket(email: string): Promise<MerchLinkTicket | null>;
  /** The holder's own merch page. */
  merchUrl(registrationId: string): string;
  send(input: { to: string; name: string; merchUrl: string; registrationId: string }): Promise<unknown>;
  /** Run after the response has gone. `after()` from next/server in the app. */
  defer(task: () => Promise<void>): void;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normaliseMerchLinkEmail(raw: unknown): string | null {
  const email = String(raw ?? '').trim().toLowerCase();
  if (!email || email.length > 254 || !EMAIL.test(email)) return null;
  return email;
}

export async function requestMerchLinkCore(
  input: { email: unknown; ip: string | undefined },
  deps: MerchLinkDeps,
): Promise<MerchLinkState> {
  const email = normaliseMerchLinkEmail(input.email);
  if (!email) return { error: MERCH_LINK_BAD_EMAIL };
  if (!(await deps.ipAllowed(input.ip))) return { error: MERCH_LINK_TOO_MANY };

  deps.defer(async () => {
    try {
      if (!(await deps.emailAllowed(email))) return;
      const ticket = await deps.findTicket(email);
      if (!ticket) return;
      await deps.send({
        to: ticket.email,
        name: ticket.name,
        merchUrl: deps.merchUrl(ticket.registrationId),
        registrationId: ticket.registrationId,
      });
    } catch (err) {
      console.error('[merch-link] could not send a merch link', err);
    }
  });
  return { sent: true, message: MERCH_LINK_SENT };
}
