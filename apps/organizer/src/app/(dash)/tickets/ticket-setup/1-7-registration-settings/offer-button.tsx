'use client';

import { useActionState } from 'react';
import { SubmitButton } from '../../../form';
import { offerSeatAction, type WaitlistActionState } from './actions';

/** Offer a seat to one row; the answer stays beside the button. */
export function OfferButton({ id, label = 'Offer a seat', disabled }: { id: string; label?: string; disabled?: boolean }) {
  const [state, action] = useActionState<WaitlistActionState, FormData>(offerSeatAction, {});
  return (
    <form action={action} style={{ display: 'inline-block' }}>
      <input type="hidden" name="id" value={id} />
      <SubmitButton small pendingLabel="Offering…" disabled={disabled}>
        {label}
      </SubmitButton>
      {state.error ? (
        <div role="alert" style={{ color: 'var(--danger)', fontSize: 12, marginTop: 4, maxWidth: 260 }}>
          {state.error}
        </div>
      ) : state.message ? (
        <div role="status" style={{ fontSize: 12, marginTop: 4, maxWidth: 260 }}>
          {state.message}
        </div>
      ) : null}
    </form>
  );
}
