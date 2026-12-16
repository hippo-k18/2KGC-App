'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import type { MerchLinkState } from '@/lib/merch-link-core';
import { findMyTicket } from './actions';

/**
 * "Find my ticket" (T582): the address a ticket was bought with, and the
 * holder's own merch link by email. The page says the same thing whether or
 * not the address holds a ticket.
 */
export function FindMyTicket() {
  const [state, action] = useActionState<MerchLinkState, FormData>(findMyTicket, {});
  return (
    <form action={action} className="merch-find" aria-labelledby="find-title">
      <h2 className="merch-title" id="find-title">
        Find my ticket
      </h2>
      <p className="hint">Enter the email address you bought your ticket with and we will email you your merch link.</p>
      {state.error && (
        <p className="notice bad" role="alert">
          {state.error}
        </p>
      )}
      {state.sent ? (
        <p className="notice" role="status">
          {state.message}
        </p>
      ) : (
        <div className="merch-find-row">
          <div className="field">
            <label htmlFor="find-email" className="sr-only">
              Email address
            </label>
            <input id="find-email" name="email" type="email" autoComplete="email" required placeholder="you@example.com" />
          </div>
          <Send />
        </div>
      )}
    </form>
  );
}

function Send() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn btn-primary" disabled={pending}>
      {pending ? 'Sending…' : 'Email my link'}
    </button>
  );
}
