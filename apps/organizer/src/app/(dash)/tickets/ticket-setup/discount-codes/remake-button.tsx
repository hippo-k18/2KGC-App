'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { remakeFreeItemCodeAction, type RemakeState } from './actions';

/**
 * "Remake code at today's price" (T594), with what happened shown under it
 * (T601): a refusal, a Stripe failure, or a rollback that left the old code
 * off. Disabled while the remake runs, so one click is one remake; the server
 * refuses a second one as well.
 */
export function RemakeButton({ id }: { id: string }) {
  const [state, action] = useActionState<RemakeState, FormData>(remakeFreeItemCodeAction, {});
  return (
    <form action={action} style={{ marginTop: 4 }}>
      <input type="hidden" name="id" value={id} />
      <Submit />
      {state.error && (
        <div className="error" role="alert" style={{ fontSize: 11, marginTop: 4 }}>
          {state.error}
        </div>
      )}
      {state.ok && state.message && (
        <div role="status" style={{ fontSize: 11, marginTop: 4 }}>
          {state.message}
        </div>
      )}
    </form>
  );
}

function Submit() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      className="whova-btn-main"
      disabled={pending}
      aria-busy={pending}
      style={{ fontSize: 12, minHeight: 28, padding: '0 10px' }}
    >
      {pending ? 'Remaking in Stripe…' : 'Remake code at today’s price'}
    </button>
  );
}
