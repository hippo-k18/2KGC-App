'use client';

import type { TrackOption } from '@/lib/data';
import type { ReviewerRow } from '@/lib/reviewers';
import type { SubmissionRow } from '@/lib/submissions';
import {
  CheckboxField,
  Field,
  FieldSet,
  FormActions,
  FormBanner,
  FormGrid,
  FieldIdScope,
  Select,
  SubmitButton,
  ActionForm,
  useFormAction,
} from '../../../form';
import { reviewerLoadLabel } from '@kgc/scripts/src/lib/review-core';
import { useState } from 'react';
import { assignByTrackAction, assignReviewerAction, inviteReviewerAction } from './actions';
import { OverLimitWarning } from './over-limit';

/**
 * Adding somebody to the programme committee.
 *
 * ── Tracks, not free text ──────────────────────────────────────────────────
 *
 * `ReviewerDoc.trackIds` holds `tracks/{id}` ids and this is why: assignment by
 * topic matches on them, and a matcher over free text returns nothing for the
 * reviewer who typed "Knowledge Graphs" where the call says "Knowledge Graph
 * Engineering" — a mismatch that looks exactly like a reviewer with no
 * expertise.
 */
export function InviteReviewerForm({ tracks }: { tracks: TrackOption[] }) {
  const [state, action] = useFormAction(inviteReviewerAction, {}, { resetOnSuccess: true });

  return (
    <FieldIdScope scope="reviewer">
      <ActionForm run={action}>
        <FormBanner state={state} />

        <FormGrid>
          <Field label="Name" name="name" required maxLength={120} width="lg" />
          <Field label="Email" name="email" type="email" required width="lg" />
        </FormGrid>

        <FormGrid>
          <Field
            label="Affiliation"
            name="affiliation"
            maxLength={120}
            width="lg"
            hint="Helps the committee spot conflicts of interest."
          />
          <Field
            label="Most submissions they will take"
            name="maxAssignments"
            type="number"
            min={1}
            max={200}
            defaultValue={10}
            width="sm"
            hint="Assignment never gives them more than this."
          />
        </FormGrid>

        <FieldSet
          legend="Tracks they cover"
          hint={
            tracks.length === 0
              ? 'No tracks have been entered for this event, so assignment by topic has nothing to match on. Add them in Track Manager.'
              : 'What assignment by topic matches on. A reviewer with no tracks can still be assigned by hand.'
          }
          inline
        >
          {tracks.map((t) => (
            <CheckboxField key={t.id} name="trackIds" value={t.id} label={t.name} />
          ))}
        </FieldSet>

        <FormActions>
          <SubmitButton>Add reviewer</SubmitButton>
        </FormActions>
      </ActionForm>
    </FieldIdScope>
  );
}

/**
 * One reviewer, one submission, chosen by hand.
 *
 * The list of submissions is deliberately every one that is not a draft or a
 * withdrawal, rather than only the unassigned: a chair adding a third opinion to
 * a contested paper is doing something the matcher would not.
 */
export function AssignForm({
  reviewers,
  submissions,
}: {
  reviewers: ReviewerRow[];
  submissions: SubmissionRow[];
}) {
  const [state, action] = useFormAction(assignReviewerAction, {}, {
    resetOnSuccess: true,
    onSuccess: () => setChosen(''),
  });
  const [chosen, setChosen] = useState('');

  return (
    <FieldIdScope scope="assign">
      <ActionForm run={action}>
        <FormBanner state={state} />
        <FormGrid>
          <Select
            label="Submission"
            name="submissionId"
            required
            placeholder="Choose one…"
            width="xl"
            options={submissions.map((s) => ({
              value: s.id,
              label: `${s.title || 'Untitled'} · ${s.reviewsSubmitted}/${s.reviewsAssigned} reviews`,
            }))}
          />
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
    </FieldIdScope>
  );
}

/** The bulk matcher. Runs immediately and reports what it did. */
export function AssignByTrackForm({ callId, target }: { callId: string; target: number }) {
  const [state, action] = useFormAction(assignByTrackAction, {});

  return (
    <ActionForm run={action}>
      <FormBanner state={state} />
      <input type="hidden" name="callId" value={callId} />
      <p className="body-2">
        Gives every submission with a track up to {target} reviewer{target === 1 ? '' : 's'} whose
        own tracks include it, least-loaded first, never past what a reviewer said they would take.
        A submission that already has enough reviewers is left alone.
      </p>
      <FormActions>
        <SubmitButton variant="secondary" pendingLabel="Matching…">
          Assign by track
        </SubmitButton>
      </FormActions>
    </ActionForm>
  );
}
