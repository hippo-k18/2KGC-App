'use client';

import { useActionState } from 'react';
import { joinWaitlistAction, type WaitlistState } from './actions';

export function JoinWaitlistForm({ tierId, tierName }: { tierId: string; tierName: string }) {
  const [state, action, pending] = useActionState<WaitlistState, FormData>(joinWaitlistAction, {});

  if (state.ok) {
    return (
      <p className="notice" role="status">
        {state.already
          ? `You're already on the waitlist for ${tierName}. We'll email you if a seat opens.`
          : `You're on the waitlist for ${tierName}. We've sent you an email, and we'll write again if a seat opens.`}
      </p>
    );
  }

  return (
    <form action={action} className="ticket-form" style={{ maxWidth: 440 }}>
      {state.error ? (
        <p className="notice bad" role="alert">
          {state.error}
        </p>
      ) : null}
      <input type="hidden" name="tier" value={tierId} />
      <div className="field">
        <label htmlFor="wl-name">Full name</label>
        <input id="wl-name" name="name" required autoComplete="name" maxLength={120} />
      </div>
      <div className="field">
        <label htmlFor="wl-email">Email</label>
        <input id="wl-email" name="email" type="email" required autoComplete="email" maxLength={254} />
      </div>
      <button type="submit" className="btn btn-primary" disabled={pending}>
        {pending ? 'Joining…' : 'Join the waitlist'}
      </button>
    </form>
  );
}
