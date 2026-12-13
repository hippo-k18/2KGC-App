'use client';

import { useActionState, useState } from 'react';
import {
  BANNER_ALT_MAX,
  BANNER_PLACEMENTS,
  BANNER_PLACEMENT_LABEL,
  BANNER_RECOMMENDED,
  BANNER_WEIGHT_MAX,
  BANNER_WEIGHT_MIN,
  type BannerRow,
} from '@kgc/shared';
import { ImageField } from '@/components/image-field';
import {
  CheckboxField,
  Field,
  FieldSet,
  FormActions,
  FormBanner,
  FormGrid,
  Select,
  SubmitButton,
  type FormState,
} from '../../../form';
import { saveBannerAction } from './actions';

/** Add or edit one banner. */
export function BannerForm({
  existing,
  sponsors,
}: {
  existing?: BannerRow;
  /** With the weight their tier gives, for the hint beside Weight. */
  sponsors: { id: string; name: string; tierWeight: number }[];
}) {
  const [state, action] = useActionState<FormState, FormData>(saveBannerAction, {});
  const [link, setLink] = useState<'sponsor' | 'url'>(existing?.link ?? 'sponsor');
  const [sponsorId, setSponsorId] = useState(existing?.sponsorId ?? '');
  const tierWeight = sponsors.find((s) => s.id === sponsorId)?.tierWeight;
  const { width, height } = BANNER_RECOMMENDED;

  return (
    <form action={action}>
      {existing && <input type="hidden" name="id" value={existing.id} />}
      <FormBanner state={state} />

      <Select
        name="sponsorId"
        label="Sponsor"
        required
        width="lg"
        defaultValue={existing?.sponsorId ?? ''}
        placeholder="Choose…"
        options={sponsors.map((s) => ({ value: s.id, label: s.name }))}
        onChange={(e) => setSponsorId(e.currentTarget.value)}
        error={state.fieldErrors?.sponsorId}
      />

      <ImageField
        name="artwork"
        label="Banner artwork"
        currentUrl={existing?.imageURL}
        maxEdge={1200}
        previewSize={160}
        help={`${width} x ${height} pixels (4:1) reads best in the app and on the website. PNG, JPEG, WebP or GIF. Keep text large: on a phone the banner is about 350 pixels wide.`}
      />
      {state.fieldErrors?.artwork ? (
        <p className="whova-form-error-message" role="alert">
          {state.fieldErrors.artwork}
        </p>
      ) : null}

      <Field
        name="alt"
        label="Description for screen readers"
        defaultValue={existing?.alt}
        maxLength={BANNER_ALT_MAX}
        width="xl"
        error={state.fieldErrors?.alt}
        hint="What the banner says. Left blank, the sponsor's name is read out."
      />

      <FieldSet legend="When tapped, open">
        <CheckboxField
          name="link"
          value="url"
          label="A web page instead of the sponsor's page in the app"
          checked={link === 'url'}
          onChange={(on) => setLink(on ? 'url' : 'sponsor')}
        />
        {link === 'url' ? (
          <Field
            name="url"
            label="Web address"
            type="url"
            inputMode="url"
            defaultValue={existing?.url}
            placeholder="https://example.com/kgc"
            width="xl"
            error={state.fieldErrors?.url}
          />
        ) : null}
      </FieldSet>

      <FieldSet legend="Placements" error={state.fieldErrors?.placements}>
        {BANNER_PLACEMENTS.map((p) => (
          <CheckboxField
            key={p}
            name="placements"
            value={p}
            label={BANNER_PLACEMENT_LABEL[p]}
            description={
              p === 'leaderboard'
                ? 'Sold to one sponsor at a time. Shown on the leaderboard in the app.'
                : p === 'registration'
                  ? 'The page a buyer sees after paying for a ticket.'
                  : undefined
            }
            defaultChecked={existing ? existing.placements.includes(p) : p === 'home'}
          />
        ))}
      </FieldSet>

      <FormGrid>
        <Field
          name="weight"
          label="Weight"
          type="number"
          min={BANNER_WEIGHT_MIN}
          max={BANNER_WEIGHT_MAX}
          step={1}
          defaultValue={existing?.weight}
          placeholder={tierWeight ? `By tier (${tierWeight})` : 'By tier'}
          width="sm"
          error={state.fieldErrors?.weight}
          hint="How often it comes round in the rotation. Blank uses the sponsor's tier."
        />
        <Field
          name="startsOn"
          label="Start date"
          type="date"
          defaultValue={existing?.startsOn}
          width="sm"
          error={state.fieldErrors?.startsOn}
          hint="Blank starts now."
        />
        <Field
          name="endsOn"
          label="End date"
          type="date"
          defaultValue={existing?.endsOn}
          width="sm"
          error={state.fieldErrors?.endsOn}
          hint="Blank runs until paused."
        />
      </FormGrid>

      <CheckboxField
        name="active"
        label="Active"
        description="Untick to pause. A paused banner keeps its counts."
        defaultChecked={existing ? existing.active : true}
      />

      <FormActions>
        <SubmitButton pendingLabel={existing ? 'Saving…' : 'Adding…'}>
          {existing ? 'Save banner' : 'Add banner'}
        </SubmitButton>
      </FormActions>
    </form>
  );
}
