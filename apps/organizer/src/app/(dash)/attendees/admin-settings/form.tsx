'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { saveAdminSettingsAction, type AdminSettingsState } from './actions';

/** Its own component because `useFormStatus` only reports the form above it. */
function SaveButton() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="whova-btn-main primary" disabled={pending}>
      {pending ? 'Saving…' : 'Save'}
    </button>
  );
}

export function AdminSettingsForm({
  attendeeListVisible,
  contactSharingEnabled,
  attendeeMessagingEnabled,
  staffNote,
}: {
  attendeeListVisible: boolean;
  contactSharingEnabled: boolean;
  attendeeMessagingEnabled: boolean;
  staffNote: string;
}) {
  const [state, action] = useActionState<AdminSettingsState, FormData>(saveAdminSettingsAction, {});

  return (
    <form action={action}>
      {state.error && (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
      {state.ok && <p className="ok">{state.message}</p>}

      <div className="whova-form-row">
        <div className="whova-form-label">Attendee-facing</div>
        {/*
          The dashboard's own tick box rather than a bare `input`, which renders
          13px square and carries no tap box on a phone. Same change the access
          forms took.
        */}
        <label className="whova-checkbox-label">
          <input
            className="whova-checkbox-input"
            type="checkbox"
            name="attendeeListVisible"
            defaultChecked={attendeeListVisible}
          />
          <span>Attendees can browse the attendee list</span>
        </label>
        <label className="whova-checkbox-label">
          <input
            className="whova-checkbox-input"
            type="checkbox"
            name="contactSharingEnabled"
            defaultChecked={contactSharingEnabled}
          />
          <span>Attendees can share contact details with each other</span>
        </label>
        <label className="whova-checkbox-label">
          <input
            className="whova-checkbox-input"
            type="checkbox"
            name="attendeeMessagingEnabled"
            defaultChecked={attendeeMessagingEnabled}
          />
          <span>Attendees can message each other</span>
        </label>
        {/*
          All three reach the app through `settings/appAccess`, and the rules
          hold each one (T599). The list switch overrules each attendee's own
          directory choice for browsing; organizers still see the list.
        */}
        <p className="muted" style={{ fontSize: 12 }}>
          Messaging applies in every version of the app. The attendee list and contact sharing
          switches apply on the newest app version only, so make sure attendees have updated
          before turning either off. With the attendee list off, attendees
          can still open a profile from a message or a session, and organizers still see the
          list. With contact sharing off, nobody can swap details, and contacts already made
          stay. Lead scanning at sponsor booths is not affected.
        </p>
      </div>

      <div className="whova-form-row">
        <label className="whova-form-label" htmlFor="staffNote">
          Check-in staff
        </label>
        {/*
          Free text rather than a picker. There is no staff role to pick from —
          console access is an env var — and a dropdown listing people it cannot
          actually grant anything to would imply a permission system that does
          not exist.
        */}
        <input
          className="whova-text-input"
          id="staffNote"
          name="staffNote"
          defaultValue={staffNote}
          maxLength={300}
          placeholder="Who is on the desk, and when"
          style={{ maxWidth: 520, width: '100%' }}
        />
        <p className="muted" style={{ fontSize: 12 }}>
          Shown at the top of Attendee Check-in.
        </p>
      </div>

      <SaveButton />
    </form>
  );
}
