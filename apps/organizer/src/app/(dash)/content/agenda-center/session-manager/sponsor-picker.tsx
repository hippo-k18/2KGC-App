'use client';

import { useActionState } from 'react';
import { FormActions, FormBanner, Select, SubmitButton, type FormState } from '../../../form';
import { setSessionSponsorAction } from './sponsor-actions';

/** "Sponsored by" on one session (T523). Hidden and archived sponsors are not offered. */
export function SessionSponsorPicker({
  sessionId,
  current,
  sponsors,
}: {
  sessionId: string;
  current?: string;
  sponsors: { id: string; name: string }[];
}) {
  const [state, action] = useActionState<FormState, FormData>(setSessionSponsorAction, {});
  const known = !current || sponsors.some((s) => s.id === current);
  return (
    <form action={action}>
      <input type="hidden" name="sessionId" value={sessionId} />
      <FormBanner state={state} />
      <Select
        name="sponsorId"
        label="Sponsored by"
        width="lg"
        defaultValue={current ?? ''}
        options={[
          { value: '', label: 'No sponsor' },
          ...(known ? [] : [{ value: current!, label: `${current} (hidden or archived)` }]),
          ...sponsors.map((s) => ({ value: s.id, label: s.name })),
        ]}
        hint="The agenda, the session screen and Watch show the sponsor's name and logo, and tapping it opens the sponsor."
      />
      <FormActions>
        <SubmitButton small pendingLabel="Saving…">
          Save sponsor
        </SubmitButton>
      </FormActions>
    </form>
  );
}
