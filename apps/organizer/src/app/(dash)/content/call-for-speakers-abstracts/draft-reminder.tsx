'use client';

import { useState } from 'react';
import { ConfirmCodeField } from '@/components/confirm-code';
import { ActionForm, CheckboxField, FormActions, FormBanner, SubmitButton, useFormAction } from '../../form';
import { previewDraftReminderAction, sendDraftReminderAction, type DraftReminderState } from './reminder-actions';

/**
 * The reminder to finish a draft (T599). Preview, then confirm and send.
 *
 * The preview lists who it goes to and shows the email; the send posts the
 * preview's digest back, so a list or email that changed in between is
 * refused rather than sent.
 */
export function DraftReminder({ callId, date }: { callId: string; date: string }) {
  const [preview, previewRun] = useFormAction<DraftReminderState>(previewDraftReminderAction, {});
  const [sent, sendRun] = useFormAction<DraftReminderState>(sendDraftReminderAction, {});
  const [stage, setStage] = useState<'start' | 'confirm'>('start');

  if (sent.sent) {
    return (
      <div data-draft-reminder="done">
        <FormBanner state={sent} />
      </div>
    );
  }

  const shown = stage === 'confirm' && !previewRun.pending && preview.preview ? preview.preview : null;

  if (shown) {
    const nobody = shown.owed === 0;
    return (
      <ActionForm run={sendRun} data-draft-reminder="confirm">
        <input type="hidden" name="callId" value={shown.callId} />
        <input type="hidden" name="date" value={shown.date} />
        <input type="hidden" name="digest" value={shown.digest} />
        <FormBanner state={sent.ok ? {} : sent} />
        <p className="body-2" style={{ marginTop: 0 }}>
          <strong>
            {nobody
              ? 'Everyone with a draft already has this reminder.'
              : `${shown.owed} ${shown.owed === 1 ? 'person' : 'people'} with a draft.`}
          </strong>{' '}
          {shown.already > 0 && !nobody
            ? `${shown.already} already had this reminder and will not get it again. `
            : ''}
          {nobody ? '' : 'Each gets their own email from contact@knowledgegraph.tech with their own link to the draft.'}
        </p>
        {!nobody && (
          <p className="muted" style={{ fontSize: 12, overflowWrap: 'anywhere' }} data-recipients>
            To: {shown.names.join(', ')}
          </p>
        )}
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
        {!nobody && (
          <>
            <CheckboxField
              name="confirm"
              label={`Send the reminder to ${shown.owed} ${shown.owed === 1 ? 'person' : 'people'}`}
              description="It cannot be recalled once it goes."
            />
            <ConfirmCodeField id={`confirm-code-reminder-${shown.callId}`} />
          </>
        )}
        <FormActions>
          {!nobody && (
            <SubmitButton pendingLabel="Sending…">
              Send {shown.owed} email{shown.owed === 1 ? '' : 's'}
            </SubmitButton>
          )}
          <button type="button" className="whova-btn-main secondary" onClick={() => setStage('start')}>
            Back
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
      data-draft-reminder="start"
    >
      <input type="hidden" name="callId" value={callId} />
      <input type="hidden" name="date" value={date} />
      <FormBanner state={preview.error ? preview : {}} />
      <FormActions>
        <SubmitButton variant="secondary" pendingLabel="Checking…">
          Preview reminder
        </SubmitButton>
      </FormActions>
    </ActionForm>
  );
}
