'use client';

import { useActionState } from 'react';
import {
  MAX_SPONSOR_BOOTH_NEEDS,
  MAX_SPONSOR_DESCRIPTION,
  MAX_SPONSOR_TALK_TITLE,
  isSponsorExhibitor,
  linksToLines,
  staffToLines,
  type SponsorDoc,
  type SponsorTierDef,
  type WithId,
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
  Textarea,
  type FormState,
} from '../../../form';
import { saveSponsorAction } from './actions';

/**
 * Create or edit one sponsor.
 *
 * ── Why `tier` leads the form ───────────────────────────────────────────────
 *
 * It is the only field on this screen with a contract behind it. The other
 * twelve describe a company; `tier` records what they paid for, and three
 * separate surfaces read it as a *ranking*: the public sponsor page groups by it
 * and sizes the logo from it, the app's directory sorts by it, and this screen
 * groups by it. Getting it wrong is a commercial error rather than a typo, so it
 * is a constrained select over the same saved tier list those surfaces use and it
 * sits where the eye lands first.
 *
 * ── Every control here has a reader ─────────────────────────────────────────
 *
 * Checked field by field before it was added, because a control over a field
 * nothing renders is a lie the organizer only discovers at the conference. What
 * that check excluded is `downloads` — modelled, counted in the list row, and
 * rendered by no surface at all. It has no control, and the gap note on the
 * page says so.
 */
export function SponsorForm({
  existing,
  tiers,
  staff,
  requests,
}: {
  /**
   * T551: booth needs and the talk title from `sponsorContacts/{id}`. The
   * onboarding form used to collect them; with it off, staff type them here.
   */
  requests?: { boothNeeds?: string; sessionTitle?: string };
  /** From `sponsorContacts/{id}` (T523), server-only, so passed in rather than read from the sponsor. */
  staff?: { name: string; email: string; role?: string }[];
  /** Without its timestamps: a Firestore `Timestamp` cannot cross into a client component. */
  existing?: Omit<WithId<SponsorDoc>, 'createdAt' | 'updatedAt' | 'archivedAt'>;
  /** The saved tier list from the server, so the select cannot drift from the sort. */
  tiers: SponsorTierDef[];
}) {
  const [state, action] = useActionState<FormState, FormData>(saveSponsorAction, {});

  return (
    <form action={action}>
      {existing && <input type="hidden" name="id" value={existing.id} />}

      <FormBanner state={state} />

      <FormGrid>
        <Field
          name="name"
          label="Company"
          required
          defaultValue={existing?.name}
          maxLength={120}
          width="lg"
          error={state.fieldErrors?.name}
          hint={
            existing ? (
              <>
                Renaming keeps their lead scans and logo.
              </>
            ) : (
              'As it should appear in the app and on the website.'
            )
          }
        />

        <Select
          name="tier"
          label="Tier"
          required
          width="sm"
          defaultValue={existing?.tier ?? ''}
          placeholder="Choose…"
          options={tiers.map((t) => ({ value: t.id, label: t.name }))}
          error={state.fieldErrors?.tier}
          hint="What they bought. Decides logo size on the public sponsor page and position in the app."
        />
      </FormGrid>

      <ImageField
        name="logo"
        label="Logo"
        currentUrl={existing?.logoURL}
        help="PNG, JPEG, WebP or GIF. Large images are shrunk to 1024px in your browser before they are sent, so a file straight out of a brand pack is fine. A wordmark on a transparent background reads best at every tier size."
      />
      {state.fieldErrors?.logo ? (
        <p className="whova-form-error-message" role="alert">
          {state.fieldErrors.logo}
        </p>
      ) : null}

      <FormGrid>
        <Field
          name="website"
          label="Website"
          type="url"
          inputMode="url"
          defaultValue={existing?.website}
          placeholder="https://example.com"
          width="lg"
          error={state.fieldErrors?.website}
          hint="The logo on the public page links here, and the app shows a Visit website button."
        />

        <Field
          name="boothLocation"
          label="Booth number"
          defaultValue={existing?.boothLocation}
          placeholder="A12"
          width="sm"
          hint="Printed under their name in the app and used by the booth map."
        />
      </FormGrid>

      <CheckboxField
        name="exhibitor"
        label="Has a booth or stand"
        description="Shows an Exhibitor tag next to their tier in the app."
        defaultChecked={existing ? isSponsorExhibitor(existing) : false}
      />
      <Textarea
        name="boothNeeds"
        label="Booth needs"
        rows={2}
        defaultValue={requests?.boothNeeds}
        maxLength={MAX_SPONSOR_BOOTH_NEEDS}
        placeholder="Power, a table and a screen"
        hint="What they need at the stand. Kept on the dashboard only, never shown in the app."
      />
      <CheckboxField
        name="shown"
        label="Show in the app and on the website"
        description="Untick to keep a sponsor off both while their page is not ready."
        defaultChecked={existing ? existing.hidden !== true : true}
      />

      <Textarea
        name="description"
        label="About"
        rows={4}
        defaultValue={existing?.description}
        maxLength={MAX_SPONSOR_DESCRIPTION}
        error={state.fieldErrors?.description}
        hint="Shown on the sponsor's own screen in the app. The website shows logos only."
      />

      <Textarea
        name="offers"
        label="At the booth"
        rows={4}
        defaultValue={existing?.offers?.join('\n')}
        placeholder={'Live demo at 2pm each day\nFree espresso all conference'}
        error={state.fieldErrors?.offers}
        hint="One per line, as phrases rather than paragraphs. The directory row shows the first two."
      />

      <Textarea
        name="links"
        label="Other links"
        rows={3}
        defaultValue={linksToLines(existing?.links)}
        placeholder={'LinkedIn, https://www.linkedin.com/company/example\nCareers, https://example.com/jobs'}
        error={state.fieldErrors?.links}
        hint="One per line: a label, a comma, then the address. Shown on their screen in the app."
      />

      <FieldSet
        legend="Main contact"
        hint="Where sponsorship logistics go. Message Sponsors mails exactly this address."
      >
        <FormGrid>
          <Field name="contactName" label="Name" defaultValue={existing?.contactName} width="lg" />
          <Field
            name="contactEmail"
            label="Email"
            type="email"
            defaultValue={existing?.contactEmail}
            placeholder="partnerships@company.com"
            width="lg"
            error={state.fieldErrors?.contactEmail}
          />
        </FormGrid>
      </FieldSet>

      <Textarea
        name="staff"
        label="Staff"
        rows={4}
        defaultValue={staffToLines(staff)}
        placeholder={'Ana Diaz, ana@example.com, Booth lead\nSam Lee, sam@example.com'}
        error={state.fieldErrors?.staff}
        hint="One person per line: name, email, and a role if you like. Staff sign in to the KGC app with the address listed here to scan badges at the stand."
      />

      <Field
        name="sessionTitle"
        label="Talk title"
        defaultValue={requests?.sessionTitle}
        maxLength={MAX_SPONSOR_TALK_TITLE}
        width="xl"
        error={state.fieldErrors?.sessionTitle}
        hint="If their package includes a talk. Kept on the dashboard only. Link the session itself under Sponsored sessions."
      />

      <FormActions>
        <SubmitButton pendingLabel={existing ? 'Saving…' : 'Adding…'}>
          {existing ? 'Save changes' : 'Add sponsor'}
        </SubmitButton>
      </FormActions>
    </form>
  );
}
