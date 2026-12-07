'use client';

import { useActionState } from 'react';
import { saveBadgeLayoutAction, type BadgeLayoutState } from './actions';

/** Size, and which lines the kiosk badge carries (T535). */
export function BadgeLayoutForm({
  value,
}: {
  value: { size: string; showTitle: boolean; showCompany: boolean; showLogo: boolean };
}) {
  const [state, action, pending] = useActionState<BadgeLayoutState, FormData>(saveBadgeLayoutAction, {});
  return (
    <form action={action}>
      <div className="toolbar" style={{ flexWrap: 'wrap', gap: 18 }}>
        <label style={{ alignItems: 'center', display: 'flex', gap: 6, fontWeight: 400 }}>
          <input type="radio" name="size" value="4x3" defaultChecked={value.size !== 'a6'} /> 4 × 3 in label
        </label>
        <label style={{ alignItems: 'center', display: 'flex', gap: 6, fontWeight: 400 }}>
          <input type="radio" name="size" value="a6" defaultChecked={value.size === 'a6'} /> A6 card
        </label>
        <span style={{ borderLeft: '1px solid var(--hairline)', height: 20 }} />
        <label style={{ alignItems: 'center', display: 'flex', gap: 6, fontWeight: 400 }}>
          <input type="checkbox" name="showTitle" defaultChecked={value.showTitle} /> Job title
        </label>
        <label style={{ alignItems: 'center', display: 'flex', gap: 6, fontWeight: 400 }}>
          <input type="checkbox" name="showCompany" defaultChecked={value.showCompany} /> Company
        </label>
        <label style={{ alignItems: 'center', display: 'flex', gap: 6, fontWeight: 400 }}>
          <input type="checkbox" name="showLogo" defaultChecked={value.showLogo} /> KGC logo
        </label>
        <button type="submit" className="whova-btn-main primary small" disabled={pending}>
          {pending ? 'Saving…' : 'Save'}
        </button>
        {state.ok ? <span className="muted">Saved.</span> : null}
        {state.error ? <span className="error">{state.error}</span> : null}
      </div>
    </form>
  );
}
