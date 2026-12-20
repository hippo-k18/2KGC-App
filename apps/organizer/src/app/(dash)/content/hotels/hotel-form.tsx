'use client';

import { HOTEL_LIMITS } from '@kgc/shared';
import {
  ActionForm,
  CheckboxField,
  Field,
  FormActions,
  FormBanner,
  FormGrid,
  SubmitButton,
  Textarea,
  useFormAction,
  type FormState,
} from '../../form';
import { saveHotelAction } from './actions';

export interface EditableHotel {
  id: string;
  name: string;
  url: string;
  address: string;
  rate: string;
  bookBy: string;
  note: string;
  visible: boolean;
  /** `hotelVersion()` of the hotel when the form was opened. */
  version: string;
}

export function HotelForm({ existing }: { existing?: EditableHotel }) {
  // Not useActionState: that empties the form when a field is refused.
  const [state, run] = useFormAction<FormState>(saveHotelAction, {}, { resetOnSuccess: !existing });
  const err = state.fieldErrors;
  return (
    <ActionForm run={run}>
      {existing && <input type="hidden" name="id" value={existing.id} />}
      {existing && <input type="hidden" name="version" value={existing.version} />}
      <FormBanner state={state} />
      <Field
        name="name"
        label="Hotel"
        required
        defaultValue={existing?.name}
        error={err?.name}
        maxLength={HOTEL_LIMITS.name}
        width="lg"
      />
      <Field
        name="url"
        label="Booking link"
        required
        type="url"
        defaultValue={existing?.url}
        error={err?.url}
        placeholder="https://…"
        maxLength={HOTEL_LIMITS.url}
        width="lg"
        hint="The page where a guest books, with the group code in it if there is one."
      />
      <Field
        name="address"
        label="Address"
        defaultValue={existing?.address}
        error={err?.address}
        maxLength={HOTEL_LIMITS.address}
        width="lg"
      />
      <FormGrid>
        <Field
          name="rate"
          label="Rate"
          defaultValue={existing?.rate}
          error={err?.rate}
          maxLength={HOTEL_LIMITS.rate}
          hint="Shown as typed."
        />
        <Field
          name="bookBy"
          label="Book by"
          type="date"
          defaultValue={existing?.bookBy}
          error={err?.bookBy}
          hint="The last day for the group rate."
        />
      </FormGrid>
      <Textarea
        name="note"
        label="Note"
        defaultValue={existing?.note}
        error={err?.note}
        rows={2}
        maxLength={HOTEL_LIMITS.note}
      />
      <CheckboxField
        name="visible"
        label="Show on the website and in the app"
        defaultChecked={existing?.visible ?? true}
      />
      <FormActions>
        <SubmitButton pendingLabel="Saving…">{existing ? 'Save changes' : 'Add hotel'}</SubmitButton>
      </FormActions>
    </ActionForm>
  );
}
