'use client';

import { useActionState, useState } from 'react';
import type { CertificateRule, CertificateTemplate } from '@kgc/shared';
import { ConfirmCodeField } from '@/components/confirm-code';
import { ImageField } from '@/components/image-field';
import { CheckboxField, Field, FormActions, FormBanner, FormGrid, Select, SubmitButton, Textarea } from '../../form';
import {
  emailCertificatesAction,
  issueTemplateAction,
  saveTemplateAction,
  type CertificateActionState,
} from './actions';

/**
 * One certificate template: its wording, its signatory, its mark and the rule
 * that decides who gets it (T567). Saving changes nothing already issued;
 * Issue pins the current wording onto everybody the rule admits.
 */
export function TemplateForm({
  template,
  surveys,
  qualifying,
}: {
  template: CertificateTemplate;
  surveys: { id: string; title: string }[];
  qualifying: number;
}) {
  const [saved, save] = useActionState<CertificateActionState, FormData>(saveTemplateAction, {});
  const [issued, issue] = useActionState<CertificateActionState, FormData>(issueTemplateAction, {});
  const [rule, setRule] = useState<CertificateRule>(template.rule);
  const ce = template.kind === 'ce';

  return (
    <>
      <form action={save}>
        <FormBanner state={saved} />
        <input type="hidden" name="templateId" value={template.id} />
        <input type="hidden" name="kind" value={template.kind} />

        <Field label="Title" name="title" defaultValue={template.title} required autoComplete="off" />
        <Textarea
          label="Wording"
          name="statement"
          rows={2}
          defaultValue={template.statement}
          required
          hint="Printed after the attendee's name."
        />
        <FormGrid>
          <Field label="Signed by" name="signatoryName" defaultValue={template.signatoryName} required autoComplete="off" />
          <Field label="Their role" name="signatoryRole" defaultValue={template.signatoryRole} autoComplete="off" />
        </FormGrid>

        <FormGrid>
          <Select
            label="Issue to"
            name="rule"
            value={rule}
            onChange={(e) => setRule(e.target.value as CertificateRule)}
            options={[
              { value: 'door', label: 'People checked in at the door' },
              { value: 'sessions', label: 'People who attended sessions' },
              { value: 'survey', label: 'People who submitted a survey' },
            ]}
          />
          {rule === 'sessions' ? (
            <Field
              label="At least this many sessions"
              name="minSessions"
              type="number"
              min={1}
              step={1}
              defaultValue={String(template.minSessions ?? 1)}
            />
          ) : null}
          {rule === 'survey' ? (
            <Select
              label="Survey"
              name="surveyId"
              defaultValue={template.surveyId ?? ''}
              placeholder="Pick a survey"
              options={surveys.map((s) => ({ value: s.id, label: s.title }))}
            />
          ) : null}
        </FormGrid>

        {ce ? (
          <>
            <CheckboxField
              name="ceuOnly"
              defaultChecked={Boolean(template.requiresTierId)}
              label="Only holders of the Continuing education units add-on"
            />
            <Field
              label="CE hours"
              name="ceHours"
              type="number"
              min={0}
              max={100}
              step={0.25}
              defaultValue={template.ceMinutes ? String(template.ceMinutes / 60) : ''}
              hint="Blank: the scheduled length of the sessions each person was counted into."
            />
          </>
        ) : null}

        <input type="hidden" name="currentLogoUrl" value={template.logoUrl ?? ''} />
        <ImageField
          name="logo"
          label="Mark"
          currentUrl={template.logoUrl}
          help="PNG or JPEG prints on the PDF. Certificates already issued keep the mark they were issued with."
        />

        <FormActions>
          <SubmitButton>Save</SubmitButton>
        </FormActions>
      </form>

      <form action={issue} style={{ marginTop: 12 }}>
        <FormBanner state={issued} successFallback="Issued." />
        <input type="hidden" name="templateId" value={template.id} />
        <SubmitButton pendingLabel="Issuing…" variant="secondary" disabled={!template.saved || qualifying === 0}>
          {template.saved
            ? `Issue to ${qualifying} ${qualifying === 1 ? 'person' : 'people'}`
            : 'Save before issuing'}
        </SubmitButton>
      </form>
    </>
  );
}

/** Email every holder not yet emailed their link. Count typed back, plus a fresh code. */
export function EmailCertificatesForm({ pending }: { pending: number }) {
  const [state, action] = useActionState<CertificateActionState, FormData>(emailCertificatesAction, {});
  if (pending === 0) {
    return (
      <>
        <FormBanner state={state} />
        <p className="body-2">Everybody holding a certificate has been emailed.</p>
      </>
    );
  }
  return (
    <form action={action}>
      <FormBanner state={state} />
      <p className="body-2">
        {pending} {pending === 1 ? 'person' : 'people'} will get one email with a link to their certificates as
        PDF. People already emailed are skipped.
      </p>
      <Field
        label={`Type ${pending} to confirm`}
        name="confirmCount"
        inputMode="numeric"
        autoComplete="off"
        width="sm"
      />
      <ConfirmCodeField id="certificates-email-code" />
      <FormActions>
        <SubmitButton pendingLabel="Sending…">Email certificates</SubmitButton>
      </FormActions>
    </form>
  );
}
