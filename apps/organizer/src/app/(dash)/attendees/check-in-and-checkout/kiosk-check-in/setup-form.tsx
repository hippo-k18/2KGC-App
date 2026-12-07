'use client';

import { useActionState, useEffect } from 'react';
import type { BadgeSize } from '@kgc/shared';
import { startKioskAction, type StartKioskState } from './actions';

/**
 * Set a kiosk up, then start it on this browser (T535).
 *
 * Everything the kiosk needs is chosen here, by staff, and saved on the
 * server: nothing about the station is in its URL any more, so nobody at the
 * kiosk can change the list it counts into or turn badges off by editing an
 * address.
 */
export function KioskSetupForm({
  lists,
  defaultList,
  defaultSize,
}: {
  lists: { id: string; name: string; kind: string }[];
  defaultList?: string;
  defaultSize: BadgeSize;
}) {
  const [state, action, pending] = useActionState<StartKioskState, FormData>(startKioskAction, {});
  // A full page load, replacing this page in history: the kiosk document then
  // holds nothing of the dashboard, and Back cannot return to it.
  useEffect(() => {
    if (state.started) window.location.replace(state.started);
  }, [state.started]);
  return (
    <form action={action} className="kiosk-setup">
      <div className="form-row">
        <div className="whova-form-group">
          <div className="whova-form-label">
            <label htmlFor="station">Station name</label>
            <span className="whova-form-label-suffix">*</span>
          </div>
          <input id="station" name="station" className="whova-text-input" defaultValue="Kiosk 1" maxLength={40} autoComplete="off" required />
        </div>
        <div className="whova-form-group">
          <div className="whova-form-label">
            <label htmlFor="list">Check-in list</label>
          </div>
          <select id="list" name="list" className="whova-text-input" defaultValue={defaultList}>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} ({l.kind})
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="form-row">
        <div className="whova-form-group">
          <div className="whova-form-label">
            <label htmlFor="badge">Badges</label>
          </div>
          <label style={{ alignItems: 'center', display: 'flex', gap: 8, fontWeight: 400 }}>
            <input id="badge" type="checkbox" name="badge" defaultChecked /> Print a badge when somebody checks in
          </label>
        </div>
        <div className="whova-form-group">
          <div className="whova-form-label">
            <label htmlFor="size">Badge size</label>
          </div>
          <select id="size" name="size" className="whova-text-input" defaultValue={defaultSize}>
            <option value="4x3">4 × 3 in label</option>
            <option value="a6">A6 card</option>
          </select>
        </div>
      </div>
      <div className="form-row">
        <div className="whova-form-group">
          <div className="whova-form-label">
            <label htmlFor="pin">Exit PIN</label>
            <span className="whova-form-label-suffix">*</span>
          </div>
          <input id="pin" name="pin" className="whova-text-input" type="password" inputMode="numeric" pattern="\d{4,8}" minLength={4} maxLength={8} autoComplete="new-password" required />
        </div>
        <div className="whova-form-group">
          <div className="whova-form-label">
            <label htmlFor="pin2">PIN again</label>
            <span className="whova-form-label-suffix">*</span>
          </div>
          <input id="pin2" name="pin2" className="whova-text-input" type="password" inputMode="numeric" pattern="\d{4,8}" minLength={4} maxLength={8} autoComplete="new-password" required />
        </div>
      </div>
      <p className="body-2">
        4 to 8 digits. Staff need it to leave the kiosk. Until then this browser shows only the
        kiosk, and the rest of the dashboard is locked.
      </p>
      {state.error ? <p className="error">{state.error}</p> : null}
      <button type="submit" className="whova-btn-main primary" disabled={pending || Boolean(state.started)}>
        {pending || state.started ? 'Starting…' : 'Start the kiosk on this device'}
      </button>
    </form>
  );
}
