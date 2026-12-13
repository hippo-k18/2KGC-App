'use client';

import { ActionForm, Field, FormBanner, SubmitButton, useFormAction, type FormState } from '../../../form';
import { drawWinnersAction, makeMissingCodesAction, type DrawState } from './actions';

/** Apart from the page because they hold form state, and `ui.tsx` stays server-side. */

export function MakeCodesForm({ missing }: { missing: number }) {
  const [state, run] = useFormAction<FormState>(makeMissingCodesAction, {});
  return (
    <ActionForm run={run} style={{ display: 'inline-block' }}>
      <FormBanner state={state} style={{ marginBottom: 8 }} />
      <SubmitButton variant="secondary" small pendingLabel="Making codes…" disabled={missing === 0}>
        {missing === 0 ? 'Every booth has a code' : `Make codes for ${missing} ${missing === 1 ? 'booth' : 'booths'} without one`}
      </SubmitButton>
    </ActionForm>
  );
}

export function DrawForm({ finishers }: { finishers: number }) {
  const [state, run] = useFormAction<DrawState>(drawWinnersAction, {});
  return (
    <ActionForm run={run}>
      <FormBanner state={state} />
      {state.ok && state.winners && state.winners.length > 0 ? (
        <ol style={{ margin: '0 0 12px 18px' }}>
          {state.winners.map((w, i) => (
            <li key={i}>
              <strong>{w.name}</strong>
              {w.email ? <span style={{ color: 'var(--muted)' }}> · {w.email}</span> : null}
            </li>
          ))}
        </ol>
      ) : null}
      <Field
        label="Number of winners"
        name="winners"
        type="number"
        min={1}
        step={1}
        defaultValue="1"
        width="sm"
        required
        error={state.fieldErrors?.winners}
      />
      <SubmitButton pendingLabel="Drawing…" disabled={finishers === 0}>
        Draw winners
      </SubmitButton>
    </ActionForm>
  );
}

/** The completion list as a file, built in the browser from the rows already on the page. */
export function CsvDownload({ csv, filename, disabled }: { csv: string; filename: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      className="whova-btn-main secondary small"
      disabled={disabled}
      onClick={() => {
        const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }}
    >
      Download CSV
    </button>
  );
}

export function PrintCodesButton({ count }: { count: number }) {
  return (
    <button type="button" className="whova-btn-main primary" onClick={() => window.print()} disabled={count === 0}>
      Print {count} booth {count === 1 ? 'code' : 'codes'}
    </button>
  );
}
