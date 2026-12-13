'use client';

import { useActionState } from 'react';
import { CheckboxField, Field, FormActions, FormBanner, FormGrid, SubmitButton } from '../../../form';
import { savePolicyAction, type PolicyState } from './actions';

export function PolicyForm({
  values,
}: {
  values: { transfersEnabled: boolean; transferDeadline: string; waitlistEnabled: boolean; waitlistOfferHours: number };
}) {
  const [state, action] = useActionState<PolicyState, FormData>(savePolicyAction, {});
  return (
    <form action={action}>
      <FormBanner state={state} />
      <CheckboxField
        name="transfersEnabled"
        label="Let attendees transfer their own ticket"
        defaultChecked={values.transfersEnabled}
        description="Adds Transfer this ticket to each attendee's ticket page. The new attendee gets their own badge and confirmation, and the old ticket stops working."
      />
      <FormGrid>
        <Field
          name="transferDeadline"
          type="date"
          label="Transfer deadline"
          defaultValue={values.transferDeadline}
          hint="The last day, New York time. Blank means no deadline."
        />
      </FormGrid>
      <div style={{ marginTop: 14 }}>
        <CheckboxField
          name="waitlistEnabled"
          label="Offer a waitlist on sold-out tickets"
          defaultChecked={values.waitlistEnabled}
          description="A sold-out ticket on the website shows Join waitlist. You offer seats from the list below."
        />
      </div>
      <FormGrid>
        <Field
          name="waitlistOfferHours"
          type="number"
          min={1}
          max={336}
          label="Hold an offered seat for (hours)"
          defaultValue={String(values.waitlistOfferHours)}
        />
      </FormGrid>
      <FormActions>
        <SubmitButton>Save</SubmitButton>
      </FormActions>
    </form>
  );
}
