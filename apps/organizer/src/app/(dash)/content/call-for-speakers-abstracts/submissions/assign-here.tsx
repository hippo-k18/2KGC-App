'use client';

import { ActionForm, FormActions, FormBanner, FormGrid, Select, SubmitButton, useFormAction } from '../../../form';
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
  const [state, action] = useFormAction(assignHereAction, {}, { resetOnSuccess: true });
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
          options={reviewers.map((r) => ({
            value: r.id,
            label: `${r.name} (${r.assignedCount}/${r.maxAssignments})`,
          }))}
        />
      </FormGrid>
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
