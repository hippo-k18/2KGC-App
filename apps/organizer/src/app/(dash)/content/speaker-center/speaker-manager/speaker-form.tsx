'use client';

import { useActionState } from 'react';
import { ImageField } from '@/components/image-field';
import {
  CheckboxField,
  Field,
  FieldSet,
  FormActions,
  FormBanner,
  FormGrid,
  SubmitButton,
  Textarea,
} from '../../../form';
import { saveSpeakerAction, type SpeakerState } from './actions';

/**
 * One speaker's programme record, as a plain object.
 *
 * `getSpeaker` returns Firestore `Timestamp`s on `createdAt` / `updatedAt`, and
 * a Server Component may only hand a client component plain values. So the page
 * maps to this and the two fields nothing on this form edits never cross the
 * boundary at all.
 */
export interface EditableSpeaker {
  id: string;
  name: string;
  title?: string;
  company?: string;
  bio?: string;
  contactEmail?: string;
  photoURL?: string;
  linkedin?: string;
  x?: string;
  website?: string;
  /** Read-only here, and shown for exactly that reason. */
  userId?: string;
  sessionCount: number;
  featured?: boolean;
  displayOrder?: number;
  unlisted?: boolean;
  announced?: boolean;
}

/**
 * Create or edit one speaker.
 *
 * ── The name field is the one with consequences ─────────────────────────────
 *
 * Every other field on this form changes one document. The name changes this
 * document *and* the cached `speakerNames` on every session the speaker
 * presents, because the agenda list renders those without reading a speaker at
 * all. `saveSpeakerAction` fans that out and reports what it touched, which is
 * why this form has a second status line under the banner: "saved" and "and
 * fourteen sessions rewritten" are two different facts and an organizer
 * renaming a keynote wants both.
 *
 * ── `userId` is displayed and never submitted ───────────────────────────────
 *
 * A speaker who also bought a ticket is joined to their attendee account by
 * `SpeakerDoc.userId`. Nothing here writes it — see the action's header — but
 * an organizer editing the name of somebody with an account should be able to
 * see that is what they are doing, so it is on the form as text.
 */
export function SpeakerForm({ existing }: { existing?: EditableSpeaker }) {
  const [state, action] = useActionState<SpeakerState, FormData>(saveSpeakerAction, {});

  return (
    <form action={action}>
      {existing && <input type="hidden" name="id" value={existing.id} />}

      <FormBanner state={state} />

      {state.fanOut && (
        <p
          className={state.fanOutOk ? 'muted' : undefined}
          role={state.fanOutOk ? undefined : 'alert'}
          style={{
            fontSize: 13,
            marginTop: -8,
            ...(state.fanOutOk ? null : { color: 'var(--danger)', fontWeight: 600 }),
          }}
        >
          Agenda: {state.fanOut}
          {state.fanOutOk ? null : ' Use “Repair” on Track Manager to update them.'}
        </p>
      )}

      <Field
        name="name"
        label="Name"
        required
        defaultValue={existing?.name}
        error={state.fieldErrors?.name}
        maxLength={80}
        width="lg"
        hint={
          existing ? (
            <>
              As it appears on the agenda and the badge. Renaming updates the name on{' '}
              {existing.sessionCount === 0
                ? 'no sessions. They are not on the programme yet'
                : `their ${existing.sessionCount} session${existing.sessionCount === 1 ? '' : 's'}`}
              .
            </>
          ) : (
            'As it should appear on the agenda and the badge.'
          )
        }
      />

      <ImageField
        name="photo"
        label="Headshot"
        currentUrl={existing?.photoURL}
        previewSize={96}
        help="PNG, JPEG, WebP or GIF. Large images are shrunk to 1024px in your browser before they are sent, so a photo straight off a phone is fine."
      />

      <FormGrid>
        <Field
          name="title"
          label="Job title"
          defaultValue={existing?.title}
          placeholder="Head of Knowledge Engineering"
          maxLength={90}
        />
        <Field
          name="company"
          label="Affiliation"
          defaultValue={existing?.company}
          placeholder="Company or university"
          maxLength={90}
        />
      </FormGrid>

      <Textarea
        name="bio"
        label="Bio"
        rows={6}
        defaultValue={existing?.bio}
        hint="Shown on the speaker page in the app and on the website. Two or three sentences."
      />

      <Field
        name="contactEmail"
        label="Contact email"
        type="email"
        defaultValue={existing?.contactEmail}
        error={state.fieldErrors?.contactEmail}
        placeholder="speaker@university.edu"
        width="lg"
        hint={
          <>
            Message Speakers sends to this address first. Without one, this speaker cannot be
            emailed until they hold a ticket.
          </>
        }
      />

      <FormGrid>
        <Field
          name="linkedin"
          label="LinkedIn"
          defaultValue={existing?.linkedin}
          error={state.fieldErrors?.linkedin}
          placeholder="linkedin.com/in/…"
        />
        <Field
          name="x"
          label="X"
          defaultValue={existing?.x}
          error={state.fieldErrors?.x}
          placeholder="x.com/…"
        />
        <Field
          name="website"
          label="Website"
          defaultValue={existing?.website}
          error={state.fieldErrors?.website}
          placeholder="example.org"
        />
      </FormGrid>

      <FieldSet
        legend="On the public speakers page"
        hint={
          <>
            Controls how this speaker shows on the website.
          </>
        }
      >
        <CheckboxField
          name="unlisted"
          value="1"
          defaultChecked={existing?.unlisted}
          label="Not on the website or in the app yet"
          description={
            <>
              Set on speakers the call for papers accepts. Hides them everywhere, even when
              announced or on a session.
            </>
          }
        />

        <CheckboxField
          name="announced"
          value="1"
          defaultChecked={existing?.announced}
          label="Announce on website"
          description={
            <>
              Shows them on the speakers page with their own page, before they have a session. Their
              talk appears once a session naming them is published. Speakers on a published session
              show either way.
            </>
          }
        />
        {state.fieldErrors?.announced ? (
          <p role="alert" style={{ color: 'var(--danger)', fontSize: 13, margin: '4px 0 0' }}>
            {state.fieldErrors.announced}
          </p>
        ) : null}

        <CheckboxField
          name="featured"
          value="1"
          defaultChecked={existing?.featured}
          label="Highlight in “Our First Speakers”"
          description={
            <>
              Shows them in the large cards at the top of the speakers page, above the main grid.
            </>
          }
        />

        <Field
          name="displayOrder"
          label="Position"
          type="number"
          min={0}
          step={1}
          width="sm"
          defaultValue={existing?.displayOrder}
          hint={
            <>
              Lower numbers come first. Speakers with no number sort by surname after everyone who
              has one.
            </>
          }
        />
      </FieldSet>

      {existing?.userId ? (
        <p className="muted" style={{ fontSize: 12 }}>
          This speaker is linked to an attendee account. Saving this form does not change that
          link.
        </p>
      ) : null}

      <FormActions>
        <SubmitButton pendingLabel="Saving…">
          {existing ? 'Save changes' : 'Add speaker'}
        </SubmitButton>
      </FormActions>
    </form>
  );
}
