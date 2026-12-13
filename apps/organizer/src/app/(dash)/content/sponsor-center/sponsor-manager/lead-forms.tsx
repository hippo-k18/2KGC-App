'use client';

import { useActionState, useState } from 'react';
import { LEAD_QUALIFIERS_MAX, type LeadQualifier } from '@kgc/shared';
import { qualifierField } from '@/lib/sponsor-leads-core';
import { Field, FieldIdScope, FormActions, FormBanner, Select, SubmitButton, Textarea, type FormState } from '../../../form';
import { saveLeadSettingsAction } from './lead-actions';

/**
 * The qualifier questions booth staff answer about each lead in the app
 * (T563), and the tags offered as chips. Rows are added and removed here; the
 * server reads them by position (`q0_label`, `q1_label`…) and keeps each
 * question's id, so rewording a question keeps the answers already given.
 */

interface Row {
  key: number;
  id: string;
  label: string;
  kind: 'choice' | 'text';
  options: string;
}

const toRow = (q: LeadQualifier, key: number): Row => ({
  key,
  id: q.id,
  label: q.label,
  kind: q.kind,
  options: (q.options ?? []).join('\n'),
});

export function LeadSettingsForm({
  sponsorId,
  qualifiers,
  tags,
}: {
  sponsorId: string;
  qualifiers: LeadQualifier[];
  tags: string[];
}) {
  const [state, action] = useActionState<FormState, FormData>(saveLeadSettingsAction, {});
  const [rows, setRows] = useState<Row[]>(() => qualifiers.map(toRow));
  const [nextKey, setNextKey] = useState(qualifiers.length);
  const update = (key: number, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  return (
    <form action={action}>
      <input type="hidden" name="id" value={sponsorId} />
      <FormBanner state={state} />
      <FieldIdScope scope="leads">
        {rows.length === 0 ? (
          <p className="muted" style={{ fontSize: 12 }}>
            No questions. Staff can still rate each lead, tag it and add a note.
          </p>
        ) : null}
        {rows.map((r, i) => (
          <div
            key={r.key}
            style={{ border: '1px solid var(--hairline)', borderRadius: 3, marginBottom: 10, padding: '8px 12px' }}
          >
            <input type="hidden" name={qualifierField(i, 'id')} value={r.id} />
            <div style={{ alignItems: 'flex-start', display: 'flex', flexWrap: 'wrap', gap: 12 }}>
              <Field
                name={qualifierField(i, 'label')}
                label={`Question ${i + 1}`}
                value={r.label}
                onChange={(e) => update(r.key, { label: e.target.value })}
                maxLength={200}
                width="lg"
                placeholder="Timeline to buy"
                error={state.fieldErrors?.[qualifierField(i, 'label')]}
              />
              <Select
                name={qualifierField(i, 'kind')}
                label="Answer"
                value={r.kind}
                onChange={(e) => update(r.key, { kind: e.target.value === 'text' ? 'text' : 'choice' })}
                width="sm"
                options={[
                  { value: 'choice', label: 'Multiple choice' },
                  { value: 'text', label: 'Short answer' },
                ]}
                error={state.fieldErrors?.[qualifierField(i, 'kind')]}
              />
              <span style={{ flex: 1 }} />
              <button
                type="button"
                className="whova-btn-main secondary small"
                style={{ marginTop: 22 }}
                onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
              >
                Remove
              </button>
            </div>
            {r.kind === 'choice' ? (
              <Textarea
                name={qualifierField(i, 'options')}
                label="Options, one per line"
                rows={3}
                value={r.options}
                onChange={(e) => update(r.key, { options: e.target.value })}
                placeholder={'This quarter\nThis year\nJust looking'}
                width="lg"
                error={state.fieldErrors?.[qualifierField(i, 'options')]}
              />
            ) : (
              <input type="hidden" name={qualifierField(i, 'options')} value="" />
            )}
          </div>
        ))}
        {state.fieldErrors?.qualifiers ? <p className="whova-form-error-message" role="alert">{state.fieldErrors.qualifiers}</p> : null}
        <button
          type="button"
          className="whova-btn-main secondary small"
          disabled={rows.length >= LEAD_QUALIFIERS_MAX}
          onClick={() => {
            setRows((rs) => [...rs, { key: nextKey, id: '', label: '', kind: 'choice', options: '' }]);
            setNextKey((k) => k + 1);
          }}
        >
          + Add a question
        </button>
        {rows.length >= LEAD_QUALIFIERS_MAX ? (
          <span className="muted" style={{ fontSize: 12, marginLeft: 8 }}>
            Up to {LEAD_QUALIFIERS_MAX} questions.
          </span>
        ) : null}

        <div style={{ marginTop: 16 }}>
          <Field
            name="tags"
            label="Suggested tags"
            defaultValue={tags.join(', ')}
            placeholder="Demo booked, Partner, Send pricing"
            width="xl"
            hint="Comma separated. Offered as one-tap tags in the app; staff can type others."
            error={state.fieldErrors?.tags}
          />
        </div>
      </FieldIdScope>
      <FormActions>
        <SubmitButton pendingLabel="Saving…">Save lead questions</SubmitButton>
      </FormActions>
    </form>
  );
}
