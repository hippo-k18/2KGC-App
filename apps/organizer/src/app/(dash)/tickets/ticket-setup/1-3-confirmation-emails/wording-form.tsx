'use client';

import { useEffect, useState } from 'react';
import {
  BUTTON_TEXT_MAX,
  BUTTON_URL_MAX,
  DEFAULT_WORDING_HINTS,
  WORDING_LIMITS,
  buttonProblems,
  wordingButtonHref,
  type ConfirmationWording,
} from '@kgc/scripts/src/lib/confirmation-wording';
import { ActionForm, Field, FormActions, FormBanner, SubmitButton, Textarea, useFormAction } from '../../../form';
import { wordingFormAction, type NoteFormState } from './actions';

/** A grey line in the form where a part that cannot be changed sits in the email. */
function Locked({ children }: { children: string }) {
  return (
    <div
      style={{
        border: '1px dashed #c4c8cf',
        borderRadius: 4,
        color: '#8a9099',
        fontSize: 12,
        margin: '4px 0 14px',
        maxWidth: 560,
        padding: '8px 10px',
      }}
    >
      <strong style={{ letterSpacing: '.04em', textTransform: 'uppercase', fontSize: 10 }}>Always included</strong>
      <div>{children}</div>
    </div>
  );
}

/**
 * The optional button under the intro (T534): text and link, checked as they
 * change, with the button drawn as it will look. An error shows once a field
 * has been left or the form sent, so typing the text first does not shout
 * about the missing link.
 */
function ButtonSection({ initial, serverErrors }: { initial: { buttonText: string; buttonUrl: string }; serverErrors?: Record<string, string> }) {
  const [text, setText] = useState(initial.buttonText);
  const [url, setUrl] = useState(initial.buttonUrl);
  const [touched, setTouched] = useState({ buttonText: false, buttonUrl: false });
  useEffect(() => {
    if (serverErrors && Object.keys(serverErrors).length) setTouched({ buttonText: true, buttonUrl: true });
  }, [serverErrors]);
  const problems = buttonProblems({ buttonText: text, buttonUrl: url });
  const href = text.trim() && !problems.buttonText && !problems.buttonUrl ? wordingButtonHref(url) : null;

  return (
    <fieldset style={{ border: 0, margin: '4px 0 6px', minWidth: 0, padding: 0 }}>
      <legend style={{ fontSize: 14, fontWeight: 600, marginBottom: 2, padding: 0 }}>Button (optional)</legend>
      <p className="muted" style={{ fontSize: 12, margin: '0 0 10px', maxWidth: 560 }}>
        Shown under the intro. Leave both boxes blank for no button.
      </p>
      <Field
        name="buttonText"
        label="Button text"
        hint="For example: Shop KGC merch"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => setTouched((t) => ({ ...t, buttonText: true }))}
        error={touched.buttonText ? problems.buttonText : undefined}
        maxLength={BUTTON_TEXT_MAX}
        width="lg"
      />
      <Field
        name="buttonUrl"
        label="Button link"
        hint="A page on our website, such as /tickets/merch, or a full address starting with https://"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        onBlur={() => setTouched((t) => ({ ...t, buttonUrl: true }))}
        error={touched.buttonUrl ? problems.buttonUrl : undefined}
        maxLength={BUTTON_URL_MAX}
        width="xl"
        inputMode="url"
        autoComplete="off"
        spellCheck={false}
      />
      {href ? (
        <div style={{ margin: '2px 0 12px' }} aria-label="Button preview">
          <span
            style={{
              background: '#1c2b4a',
              borderRadius: 4,
              color: '#ffffff',
              display: 'inline-block',
              fontSize: 15,
              fontWeight: 600,
              lineHeight: 1.2,
              padding: '12px 24px',
            }}
          >
            {text.trim().replace(/\s+/g, ' ')}
          </span>
          <div className="muted" style={{ fontSize: 12, marginTop: 6, wordBreak: 'break-all' }}>
            Opens {href}
          </div>
        </div>
      ) : null}
    </fieldset>
  );
}

/**
 * The subject, heading, intro and sign-off of the ticket confirmation, and
 * Send me a test, in one form so the test sends exactly the words on screen.
 * The grey placeholder in each box is the built-in text a blank box keeps.
 */
export function WordingForm({ values, testTo }: { values: ConfirmationWording; testTo: string }) {
  const [state, run] = useFormAction<NoteFormState>(wordingFormAction, {});
  const [dismissed, setDismissed] = useState<NoteFormState | null>(null);
  const show = !run.pending && state !== dismissed && Boolean(state.ok || state.error);

  return (
    <ActionForm run={run} onChange={() => setDismissed(state)}>
      <Field
        name="subject"
        label="Subject"
        hint="Optional. Leave blank for the built-in subject, shown in grey."
        defaultValue={values.subject}
        placeholder={DEFAULT_WORDING_HINTS.subject}
        maxLength={WORDING_LIMITS.subject}
        width="xl"
      />
      <Field
        name="heading"
        label="Heading"
        hint="Optional. The large line at the top of the email."
        defaultValue={values.heading}
        placeholder={DEFAULT_WORDING_HINTS.heading}
        maxLength={WORDING_LIMITS.heading}
        width="xl"
      />
      <Textarea
        name="intro"
        label="Intro"
        hint="Optional. Plain text. A blank line starts a new paragraph. Links starting with https:// become clickable."
        defaultValue={values.intro}
        placeholder={DEFAULT_WORDING_HINTS.intro}
        rows={5}
        maxLength={WORDING_LIMITS.intro}
        width="xl"
      />
      <ButtonSection
        initial={{ buttonText: values.buttonText, buttonUrl: values.buttonUrl }}
        serverErrors={state.fieldErrors}
      />
      <Locked>
        Order details, the price, the View your ticket link and the badge and registration desk instructions.
      </Locked>
      <Textarea
        name="signOff"
        label="Sign-off"
        hint="Optional. Shown at the end, above the footer. There is none unless you add one."
        defaultValue={values.signOff}
        placeholder={'See you in New York,\nThe KGC team'}
        rows={3}
        maxLength={WORDING_LIMITS.signOff}
        width="xl"
      />
      <Locked>The footer with the dates, the venue and how to reach us.</Locked>
      <p className="muted" style={{ fontSize: 12, margin: '0 0 10px' }}>
        You can use {'{firstName}'}, {'{eventName}'} and {'{ticketType}'} in the subject, heading, intro and
        sign-off. They are filled in for each buyer.
      </p>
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
