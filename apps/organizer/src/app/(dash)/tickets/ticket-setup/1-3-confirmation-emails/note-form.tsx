'use client';

import { useState } from 'react';
import { NOTE_LABEL_MAX, NOTE_MESSAGE_MAX, NOTE_URL_MAX } from '@kgc/scripts/src/lib/confirmation-note';
import { ActionForm, CheckboxField, Field, FormActions, FormBanner, SubmitButton, Textarea, useFormAction } from '../../../form';
import { noteFormAction, type NoteFormState } from './actions';

export interface NoteFormValues {
  enabled: boolean;
  message: string;
  buttonLabel: string;
  buttonUrl: string;
}

/**
 * The message and button, and Send me a test, in one form so the test sends
 * exactly the words on screen. The answer stays under the buttons until the
 * form is edited.
 */
export function NoteForm({ values, testTo }: { values: NoteFormValues; testTo: string }) {
  const [state, run] = useFormAction<NoteFormState>(noteFormAction, {});
  const [dismissed, setDismissed] = useState<NoteFormState | null>(null);
  const show = !run.pending && state !== dismissed && Boolean(state.ok || state.error);

  return (
    <ActionForm run={run} onChange={() => setDismissed(state)}>
      <CheckboxField
        name="enabled"
        label="Add this to ticket confirmations"
        defaultChecked={values.enabled}
        description="When off, the email goes out without it."
      />
      <div style={{ marginTop: 14 }}>
        <Textarea
          name="message"
          label="Message"
          hint="Plain text. A blank line starts a new paragraph."
          defaultValue={values.message}
          rows={5}
          maxLength={NOTE_MESSAGE_MAX}
          width="xl"
        />
        <Field
          name="buttonLabel"
          label="Button text"
          hint="Optional. For example: Shop KGC merch"
          defaultValue={values.buttonLabel}
          maxLength={NOTE_LABEL_MAX}
          width="lg"
        />
        <Field
          name="buttonUrl"
          label="Button link"
          hint="A page on our website, such as /tickets/merch, or a full address starting with https://"
          defaultValue={values.buttonUrl}
          maxLength={NOTE_URL_MAX}
          width="xl"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
        />
      </div>
      <FormActions style={{ marginTop: 8 }}>
        <SubmitButton name="intent" value="save">
          Save
        </SubmitButton>
        {testTo ? (
          <SubmitButton name="intent" value="test" variant="secondary" pendingLabel="Sending…">
            Send me a test
          </SubmitButton>
        ) : null}
      </FormActions>
      {testTo ? (
        <p className="muted" style={{ fontSize: 12, margin: '6px 0 0' }}>
          The test goes to {testTo} with the words above, saved or not, and sample order details.
        </p>
      ) : null}
      {show ? (
        <div style={{ marginTop: 12 }}>
          <FormBanner state={state} />
          {state.problems?.length ? (
            <ul className="whova-form-error-message" role="alert" style={{ display: 'block', listStyle: 'disc outside', margin: '8px 0 0', paddingLeft: 18 }}>
              {state.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </ActionForm>
  );
}
