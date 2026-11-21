'use client';

import { useState } from 'react';
import {
  ActionForm,
  CheckboxField,
  Field,
  FormActions,
  FormBanner,
  Select,
  SubmitButton,
  Textarea,
  useFormAction,
} from '../../../form';
import { previewSpeakerEmailAction, sendSpeakerEmailAction, type SpeakerEmailState } from './actions';

/**
 * "Email all speakers in this track" (T446). Write, preview, confirm.
 *
 * The preview says how many speakers it goes to and who they are; the send
 * needs the box ticked and posts that count back, so a list that changed in
 * between is refused rather than sent. Each speaker gets their own email.
 */
export function EmailSpeakers({
  callId,
  tracks,
  defaultKey,
}: {
  callId: string;
  tracks: { key: string; label: string; count: number }[];
  defaultKey?: string;
}) {
  const [key, setKey] = useState(defaultKey ?? (tracks.length === 1 ? tracks[0].key : ''));
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('Hi,\n\n\n\nBest,\nThe KGC team');
  const [preview, previewRun] = useFormAction<SpeakerEmailState>(previewSpeakerEmailAction, {});
  const [sent, sendRun] = useFormAction<SpeakerEmailState>(sendSpeakerEmailAction, {});
  const [stage, setStage] = useState<'write' | 'confirm' | 'done'>('write');

  const shown = stage === 'confirm' && !previewRun.pending && preview.preview ? preview.preview : null;
  const label = tracks.find((t) => t.key === key)?.label ?? 'this track';

  if (stage === 'done' || sent.sent) {
    return (
      <div data-email-speakers="done">
        <FormBanner state={sent} />
        <button
          type="button"
          className="whova-btn-main secondary small"
          onClick={() => {
            setStage('write');
            window.location.reload();
          }}
        >
          Write another
        </button>
      </div>
    );
  }

  if (shown) {
    return (
      <ActionForm run={sendRun} data-email-speakers="confirm">
        <input type="hidden" name="callId" value={shown.callId} />
        <input type="hidden" name="scopeKey" value={shown.key} />
        <input type="hidden" name="subject" value={shown.subject} />
        <input type="hidden" name="text" value={shown.text} />
        <input type="hidden" name="expected" value={shown.count} />
        <FormBanner state={sent.ok ? {} : sent} />
        <p className="body-2" style={{ marginTop: 0 }}>
          <strong>
            {shown.count} speaker{shown.count === 1 ? '' : 's'} in {label}.
          </strong>{' '}
          {shown.count === 1 ? 'They get' : 'Each gets'} their own email from
          contact@knowledgegraph.tech. Nobody sees anyone else&rsquo;s address, and a copy is
          kept on each submission.
        </p>
        <p className="muted" style={{ fontSize: 12, overflowWrap: 'anywhere' }} data-recipients>
          To: {shown.names.join(', ')}
        </p>
        <div
          style={{
            background: 'var(--surface-alt)',
            border: '1px solid var(--hairline)',
            borderRadius: 4,
            margin: '0 0 12px',
            padding: 12,
          }}
        >
          <strong style={{ display: 'block', marginBottom: 8 }}>{shown.subject}</strong>
          <div style={{ fontSize: 14, overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{shown.text}</div>
        </div>
        <CheckboxField
          name="confirm"
          label={`Send this to ${shown.count} speaker${shown.count === 1 ? '' : 's'}`}
          description="It cannot be recalled once it goes."
        />
        <FormActions>
          <SubmitButton pendingLabel="Sending…">
            Send {shown.count} email{shown.count === 1 ? '' : 's'}
          </SubmitButton>
          <button type="button" className="whova-btn-main secondary" onClick={() => setStage('write')}>
            Back to the message
          </button>
        </FormActions>
      </ActionForm>
    );
  }

  return (
    <ActionForm
      run={{
        ...previewRun,
        onSubmit: (e) => {
          setStage('confirm');
          previewRun.onSubmit(e);
        },
      }}
      data-email-speakers="write"
    >
      <input type="hidden" name="callId" value={callId} />
      <FormBanner state={preview.error ? preview : {}} />
      <Select
        label="Track"
        name="scopeKey"
        required
        placeholder="Choose a track"
        width="lg"
        value={key}
        onChange={(e) => setKey(e.target.value)}
        options={tracks.map((t) => ({
          value: t.key,
          label: `${t.label} (${t.count} speaker${t.count === 1 ? '' : 's'})`,
          disabled: t.count === 0,
        }))}
      />
      <Field
        label="Subject"
        name="subject"
        required
        maxLength={200}
        width="xl"
        value={subject}
        onChange={(e) => setSubject(e.target.value)}
      />
      <Textarea
        label="Message"
        name="text"
        required
        rows={10}
        width="xl"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <FormActions>
        <SubmitButton variant="secondary" pendingLabel="Checking…">
          Preview
        </SubmitButton>
      </FormActions>
    </ActionForm>
  );
}
