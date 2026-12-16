'use client';

import { reviewerLoadLabel } from '@kgc/scripts/src/lib/review-core';
import { useState } from 'react';
import { ActionForm, FormActions, FormBanner, FormGrid, Select, SubmitButton, useFormAction } from '../../../form';
import { OverLimitWarning } from '../reviewers/over-limit';
import { assignHereAction, unassignHereAction } from './actions';

/**
 * Give this submission to a reviewer already on the committee (T446). The
 * same pattern as the program chair's Assign on the Reviewers screen, for one
 * submission. A track owner sees it on their own submissions only.
 */
export function AssignHereForm({
  submissionId,
  reviewers,
}: {
  submissionId: string;
  reviewers: { id: string; name: string; assignedCount: number; maxAssignments: number }[];
}) {
  const [state, action] = useFormAction(assignHereAction, {}, {
    resetOnSuccess: true,
    onSuccess: () => setChosen(''),
  });
  const [chosen, setChosen] = useState('');
  return (
    <ActionForm run={action}>
      <input type="hidden" name="submissionId" value={submissionId} />
      <FormBanner state={state} />
      <FormGrid>
        <Select
          label="Reviewer"
          name="reviewerId"
          required
          placeholder="Choose one…"
          width="lg"
          value={chosen}
          onChange={(e) => setChosen(e.target.value)}
          options={reviewers.map((r) => ({
            value: r.id,
            label: reviewerLoadLabel(r),
          }))}
        />
      </FormGrid>
      <OverLimitWarning
        key={chosen}
        reviewer={reviewers.find((r) => r.id === chosen)}
        serverWarning={state.fieldErrors?.overLimitFor === chosen ? state.fieldErrors?.overLimit : undefined}
      />
      <FormActions>
        <SubmitButton pendingLabel="Assigning…">Assign</SubmitButton>
      </FormActions>
    </ActionForm>
  );
}

/** Take back an assignment nobody has scored yet (T446). */
export function UnassignButton({ submissionId, reviewerId }: { submissionId: string; reviewerId: string }) {
  const [state, action] = useFormAction(unassignHereAction, {});
  return (
    <ActionForm run={action}>
      <input type="hidden" name="submissionId" value={submissionId} />
      <input type="hidden" name="reviewerId" value={reviewerId} />
      <FormBanner state={state} />
      <button type="submit" className="linkish" data-unassign={reviewerId}>
        Unassign
      </button>
    </ActionForm>
  );
}
