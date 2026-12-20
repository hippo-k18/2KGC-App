'use client';

import { useRef, type FormEvent } from 'react';
import type { RubricCriterionDef } from '@kgc/shared';
import {
  Field,
  FieldIdScope,
  FormActions,
  FormBanner,
  FormGrid,
  Select,
  SubmitButton,
  Textarea,
  ActionForm,
  useFormAction,
} from '../../../form';
import type { ReviewerRow } from '@/lib/reviewers';
import {
  defaultCriteriaAction,
  deleteCriterionAction,
  saveCriterionAction,
  sendInvitationAction,
} from './actions';

/** The boxes a stale-save check compares, by `name`. */
const SEEN_FIELDS = ['label', 'min', 'max', 'description'];

/**
 * One scoring criterion: add a new one, or edit the one passed in.
 *
 * `locked` is set once reviews have been scored. The scale fields then go
 * read-only, because a 4 on 1 to 5 is not a 4 on 1 to 10 — the server refuses
 * the change as well, this only stops it being offered.
 */
export function CriterionForm({
  callId,
  existing,
  locked,
}: {
  callId: string;
  existing?: RubricCriterionDef;
  locked?: boolean;
}) {
  /*
   * What the person was looking at, field by field, sent as `seen` so the
   * server can refuse a save made over somebody else's later edit (T619).
   *
   * A page refresh hands this form new values. React moves an untouched box
   * on to them and leaves a box the person has typed in alone. So a box's
   * "seen" value is what it showed when they started typing in it, and an
   * untouched box's is what it shows now. Their own save resets it.
   */
  const before = useRef<Record<string, string>>({});
  const noteFirstEdit = (e: FormEvent<HTMLFormElement>) => {
    const box = e.target as HTMLInputElement;
    if (SEEN_FIELDS.includes(box.name) && !(box.name in before.current)) {
      before.current[box.name] = box.defaultValue;
    }
  };
  const writeSeen = (e: FormEvent<HTMLFormElement>) => {
    const form = e.currentTarget;
    const seen: Record<string, string> = {};
    for (const name of SEEN_FIELDS) {
      const box = form.elements.namedItem(name) as HTMLInputElement | null;
      seen[name] = before.current[name] ?? box?.value ?? '';
    }
    (form.elements.namedItem('seen') as HTMLInputElement).value = JSON.stringify(seen);
  };
  const [state, action] = useFormAction(saveCriterionAction, {}, {
    resetOnSuccess: !existing,
    onSuccess: () => {
      before.current = {};
    },
  });
  const [removed, remove] = useFormAction(deleteCriterionAction, {});

  return (
    // One scope per criterion: this form is rendered once to add and once
    // inline per existing criterion, so `label`, `min`, `max` and `description`
    // are on the screen four times over.
    <FieldIdScope scope={`criterion-${existing?.id ?? 'new'}`}>
      <>
        <ActionForm run={action} onInput={existing ? noteFirstEdit : undefined} onSubmitCapture={existing ? writeSeen : undefined}>
          <input type="hidden" name="callId" value={callId} />
          {existing && <input type="hidden" name="id" value={existing.id} />}
          {existing && <input type="hidden" name="seen" defaultValue="" />}
          <FormBanner state={state} />
          <FormGrid>
            <Field
              label="Name"
              name="label"
              required
              maxLength={80}
              width="lg"
              defaultValue={existing?.label}
            />
            <Field
              label="Lowest score"
              name="min"
              type="number"
              min={0}
              max={99}
              width="sm"
              defaultValue={existing?.min ?? 1}
              readOnly={Boolean(existing && locked)}
            />
            <Field
              label="Highest score"
              name="max"
              type="number"
              min={1}
              max={100}
              width="sm"
              defaultValue={existing?.max ?? 5}
              readOnly={Boolean(existing && locked)}
            />
          </FormGrid>
          <Field
            label="What reviewers should judge"
            name="description"
            maxLength={300}
            width="full"
            defaultValue={existing?.description}
            hint="Shown to reviewers beside the score."
          />
          <FormActions>
            <SubmitButton variant={existing ? 'secondary' : 'primary'}>
              {existing ? 'Save' : 'Add criterion'}
            </SubmitButton>
          </FormActions>
        </ActionForm>

        {existing && !locked && (
          // A confirm step like every other destructive button (T619). It was
          // one click, inside a panel that could be showing another criterion.
          <details style={{ marginTop: 8 }}>
            <summary className="linkish" style={{ color: 'var(--danger)', cursor: 'pointer', listStyle: 'none' }}>
              Remove this criterion
            </summary>
            <ActionForm
              run={remove}
              style={{
                background: 'var(--surface-alt)',
                border: '1px solid var(--hairline)',
                borderRadius: 4,
                marginTop: 8,
                padding: 12,
                maxWidth: 320,
              }}
            >
              <input type="hidden" name="callId" value={callId} />
              <input type="hidden" name="id" value={existing.id} />
              <FormBanner state={removed} />
              <div style={{ fontSize: 12, lineHeight: 1.5, marginBottom: 10 }}>
                This takes “{existing.label}” off the call. Reviewers stop seeing it the next time
                they open a submission.
              </div>
              <SubmitButton variant="danger" small pendingLabel="Working…">
                Remove criterion
              </SubmitButton>
            </ActionForm>
          </details>
        )}
      </>
    </FieldIdScope>
  );
}

/** Offered only on a call with no criteria, so it can never overwrite any. */
export function DefaultCriteriaForm({ callId }: { callId: string }) {
  const [state, action] = useFormAction(defaultCriteriaAction, {});
  return (
    <ActionForm run={action}>
      <input type="hidden" name="callId" value={callId} />
      <FormBanner state={state} />
      <FormActions>
        <SubmitButton variant="secondary">Start with Relevance, Originality and Clarity</SubmitButton>
      </FormActions>
    </ActionForm>
  );
}

/** Send one reviewer, or everyone, their link. The same form is the reminder. */
export function InvitationForm({
  callId,
  reviewers,
  emailOn,
}: {
  callId: string;
  reviewers: ReviewerRow[];
  emailOn: boolean;
}) {
  const [state, action] = useFormAction(sendInvitationAction, {}, { resetOnSuccess: true });

  return (
    <FieldIdScope scope="invitation">
      <ActionForm run={action}>
        <input type="hidden" name="callId" value={callId} />
        <FormBanner state={state} />
        <Select
          label="Send to"
          name="reviewerId"
          required
          placeholder="Choose…"
          width="xl"
          options={[
            { value: '__all', label: `Everyone on the committee (${reviewers.length})` },
            ...reviewers.map((r) => ({
              value: r.id,
              label: `${r.name} · ${r.assignedCount} assigned${r.lastInvitationAtMs ? ' · invited before' : ''}`,
            })),
          ]}
        />
        <Textarea
          label="A note from you"
          name="note"
          rows={4}
          maxLength={2000}
          placeholder="Optional. Shown above the link, for example when reviews are due."
        />
        <FormActions>
          <SubmitButton pendingLabel="Sending…">Send invitation</SubmitButton>
        </FormActions>
        {!emailOn && (
          <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>
            Email is not switched on yet. Until it is, copy each reviewer&rsquo;s link from the list
            above and send it yourself.
          </p>
        )}
      </ActionForm>
    </FieldIdScope>
  );
}
