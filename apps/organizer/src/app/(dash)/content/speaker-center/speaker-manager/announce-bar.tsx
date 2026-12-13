'use client';

import { ActionForm, FormActions, FormBanner, SubmitButton, useFormAction } from '../../../form';
import { bulkAnnounceAction } from './actions';

/** The id the row checkboxes name in their `form` attribute. */
export const ANNOUNCE_FORM_ID = 'speaker-announce';

const boxes = () =>
  document.querySelectorAll<HTMLInputElement>(`input[name="ids"][form="${ANNOUNCE_FORM_ID}"]`);

/**
 * Announce or un-announce every ticked speaker (T549).
 *
 * The same shape as the call for papers' bulk decision bar: the tick boxes sit
 * in the table and join this form through their `form` attribute, so the
 * table's own search form and links are not nested inside another form.
 */
export function AnnounceBar() {
  const [state, action] = useFormAction(bulkAnnounceAction, {}, { resetOnSuccess: true });

  return (
    <ActionForm id={ANNOUNCE_FORM_ID} run={action} style={{ marginTop: 16 }}>
      <h3 className="section-header">Announce on website</h3>
      <FormBanner state={state} />
      <p className="body-2">
        Tick speakers in the table, then announce them. Announced speakers show on the website’s
        speakers page with their own page, before they have a session, and are listed in the app.
        The website updates within about a minute.
      </p>
      <FormActions>
        <SubmitButton name="verb" value="announce" pendingLabel="Announcing…">
          Announce ticked
        </SubmitButton>
        <SubmitButton name="verb" value="unannounce" variant="secondary" pendingLabel="Saving…">
          Un-announce ticked
        </SubmitButton>
      </FormActions>
    </ActionForm>
  );
}

/** One row's tick box. */
export function AnnounceCheckbox({ id, name }: { id: string; name: string }) {
  return (
    <input
      type="checkbox"
      name="ids"
      value={id}
      form={ANNOUNCE_FORM_ID}
      aria-label={`Select ${name}`}
      style={{ height: 18, width: 18 }}
    />
  );
}

/** Ticks or clears every row box on the page. */
export function AnnounceSelectAll() {
  return (
    <input
      type="checkbox"
      aria-label="Select every speaker on this page"
      style={{ height: 18, width: 18 }}
      onChange={(e) => {
        const on = e.currentTarget.checked;
        boxes().forEach((box) => {
          box.checked = on;
        });
      }}
    />
  );
}
