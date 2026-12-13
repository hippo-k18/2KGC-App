'use client';

import { useActionState, useState } from 'react';
import { transferTicketAction, type TransferState } from './transfer-actions';

/**
 * Transfer this ticket (T567), under the pass on `/order/{token}`. Closed until
 * the holder opens it, because most people never need it and the page is the
 * ticket first.
 */
export function TransferPanel({ token, deadline }: { token: string; deadline?: string }) {
  const [state, action, pending] = useActionState<TransferState, FormData>(transferTicketAction, {});
  const [open, setOpen] = useState(false);

  return (
    <div className="order-transfer">
      <details open={open || Boolean(state.error)} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>Transfer this ticket</summary>
        <p>
          Give your ticket to a colleague. They get their own confirmation and badge, and your ticket
          and badge stop working. No money changes hands with us.
          {deadline ? ` You can transfer until ${deadline}.` : ''}
        </p>
        <form action={action} className="ticket-form">
          {state.error ? (
            <p className="notice bad" role="alert">
              {state.error}
            </p>
          ) : null}
          <input type="hidden" name="token" value={token} />
          <div className="field">
            <label htmlFor="tr-name">New attendee&rsquo;s full name</label>
            <input id="tr-name" name="name" required autoComplete="off" maxLength={120} />
          </div>
          <div className="field">
            <label htmlFor="tr-email">Their email</label>
            <input id="tr-email" name="email" type="email" required autoComplete="off" maxLength={254} />
          </div>
          <label className="order-transfer-confirm">
            <input type="checkbox" name="confirm" required /> I understand my ticket and badge will stop
            working.
          </label>
          <button type="submit" className="btn btn-primary" disabled={pending}>
            {pending ? 'Transferring…' : 'Transfer ticket'}
          </button>
        </form>
      </details>
    </div>
  );
}
