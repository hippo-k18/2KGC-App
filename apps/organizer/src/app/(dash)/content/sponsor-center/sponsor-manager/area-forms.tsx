'use client';

/* eslint-disable @next/next/no-img-element */
import { useActionState, useState } from 'react';
import type { SponsorDraft, SponsorOnboardingStatus, SponsorTierDef } from '@kgc/shared';
import { ONBOARDING_LABELS } from '@kgc/shared';
import { Field, FormActions, FormBanner, FormGrid, Select, SubmitButton, Textarea, type FormState } from '../../../form';
import {
  approveInviteAction,
  archiveSponsorAction,
  emailInviteAction,
  inviteSponsorAction,
  newInviteLinkAction,
  postSponsorMessageAction,
  revokeInviteAction,
  saveSponsorSessionsAction,
  type LinkState,
} from './area-actions';

/**
 * The sponsor area's panels (T523), beside the sponsor form: onboarding links,
 * linked sessions, sponsor messages and archive. Each panel is its own form
 * with its own banner, so a failed email does not look like a failed save.
 */

/** A link shown once, with a Copy button. Nothing is emailed unless asked. */
function CopyLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0' }}>
      <input
        readOnly
        value={link}
        className="whova-input"
        style={{ flex: 1, fontSize: 12 }}
        onFocus={(e) => e.currentTarget.select()}
        aria-label="Onboarding link"
      />
      <button
        type="button"
        className="whova-btn-main secondary small"
        onClick={() => {
          void navigator.clipboard?.writeText(link).then(() => setCopied(true));
        }}
      >
        {copied ? 'Copied' : 'Copy link'}
      </button>
    </div>
  );
}

/** "Invite sponsor" for a company that is not on the list yet. */
export function InviteNewSponsorForm({ tiers }: { tiers: SponsorTierDef[] }) {
  const [state, action] = useActionState<LinkState, FormData>(inviteSponsorAction, {});
  return (
    <form action={action}>
      <FormBanner state={state} />
      {state.link ? <CopyLink link={state.link} /> : null}
      <FormGrid>
        <Field name="companyName" label="Company" required width="lg" maxLength={80} error={state.fieldErrors?.companyName} />
        <Select
          name="tier"
          label="Tier"
          required
          width="sm"
          defaultValue=""
          placeholder="Choose…"
          options={tiers.map((t) => ({ value: t.id, label: t.name }))}
          error={state.fieldErrors?.tier}
        />
      </FormGrid>
      <p className="muted" style={{ fontSize: 12 }}>
        Makes a private link to a form on the KGC website where the sponsor adds their logo, description,
        links, booth needs and staff. Nothing shows in the app until you approve it.
      </p>
      <FormActions>
        <SubmitButton pendingLabel="Making link…">Make link</SubmitButton>
      </FormActions>
    </form>
  );
}

export interface InviteView {
  id: string;
  status: SponsorOnboardingStatus;
  invitedAt: string;
  invitedBy: string;
  expiresAt: string;
  expired: boolean;
  submittedAt?: string;
  approvedAt?: string;
  approvedBy?: string;
  emailedTo?: string;
  draft: SponsorDraft;
}

function DraftReview({ draft }: { draft: SponsorDraft }) {
  const row = (label: string, value: React.ReactNode) =>
    value ? (
      <tr>
        <th style={{ textAlign: 'left', verticalAlign: 'top', width: 140, fontWeight: 500 }} className="muted">
          {label}
        </th>
        <td style={{ whiteSpace: 'pre-wrap' }}>{value}</td>
      </tr>
    ) : null;
  return (
    <table className="whova-table" style={{ marginTop: 8 }}>
      <tbody>
        {row('Company', draft.name)}
        {row(
          'Logo',
          draft.logoURL ? <img src={draft.logoURL} alt="" style={{ maxHeight: 64, maxWidth: 160 }} /> : null,
        )}
        {row('About', draft.description)}
        {row('Website', draft.website)}
        {row('Links', draft.links?.map((l) => `${l.label}: ${l.url}`).join('\n'))}
        {row('Booth', draft.wantsBooth ? `Wants a booth${draft.boothNeeds ? `. ${draft.boothNeeds}` : ''}` : 'No booth')}
        {row('Staff', draft.staff?.map((p) => `${p.name}, ${p.email}${p.role ? `, ${p.role}` : ''}`).join('\n'))}
        {row('Talk title', draft.sessionTitle)}
      </tbody>
    </table>
  );
}

type Contact = { name: string; email: string };

/**
 * Who "Email it" suggests: the address it last went to, then the sponsor's
 * contact, then their staff (T525), then the staff the sponsor typed into the
 * form. Every known address is offered in the field's list too.
 */
function emailChoices(invite: InviteView, contactEmail?: string, contactName?: string, staff: Contact[] = []) {
  const all: Contact[] = [];
  const add = (c: { name?: string; email?: string } | undefined) => {
    const email = c?.email?.trim();
    if (email && !all.some((x) => x.email.toLowerCase() === email.toLowerCase())) all.push({ name: c?.name?.trim() ?? '', email });
  };
  add(invite.emailedTo ? { email: invite.emailedTo } : undefined);
  add(contactEmail ? { email: contactEmail, name: contactName } : undefined);
  staff.forEach(add);
  (invite.draft?.staff ?? []).forEach(add);
  const first = all[0];
  const named = first ? (all.find((c) => c.email === first.email && c.name) ?? first) : undefined;
  return { all, email: first?.email ?? '', name: named?.name || contactName || '' };
}

function InviteRowView({
  invite,
  contactEmail,
  contactName,
  staff,
}: {
  invite: InviteView;
  contactEmail?: string;
  contactName?: string;
  staff?: Contact[];
}) {
  const choice = emailChoices(invite, contactEmail, contactName, staff);
  const listId = `invite-emails-${invite.id}`;
  const [linkState, linkAction] = useActionState<LinkState, FormData>(newInviteLinkAction, {});
  const [mailState, mailAction] = useActionState<FormState, FormData>(emailInviteAction, {});
  const [stopState, stopAction] = useActionState<FormState, FormData>(revokeInviteAction, {});
  const [okState, okAction] = useActionState<FormState, FormData>(approveInviteAction, {});
  const open = invite.status !== 'revoked' && invite.status !== 'approved';
  const label = invite.expired && open ? 'Link expired' : ONBOARDING_LABELS[invite.status];

  return (
    <div style={{ borderTop: '1px solid var(--hairline)', padding: '10px 0' }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <strong>{label}</strong>
        <span className="muted" style={{ fontSize: 12 }}>
          Invited {invite.invitedAt} by {invite.invitedBy}
          {invite.submittedAt ? `. Submitted ${invite.submittedAt}` : ''}
          {invite.approvedAt ? `. Approved ${invite.approvedAt} by ${invite.approvedBy}` : ''}
          {open ? `. Link works until ${invite.expiresAt}` : ''}
          {invite.emailedTo ? `. Emailed to ${invite.emailedTo}` : ''}
        </span>
      </div>

      {[linkState, mailState, stopState, okState].map((s, i) => (
        <FormBanner key={i} state={s} />
      ))}
      {linkState.link ? <CopyLink link={linkState.link} /> : null}

      {invite.status === 'submitted' || invite.status === 'approved' ? <DraftReview draft={invite.draft} /> : null}

      {open ? (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8, alignItems: 'flex-end' }}>
          {invite.status === 'submitted' ? (
            <form action={okAction}>
              <input type="hidden" name="inviteId" value={invite.id} />
              <SubmitButton small pendingLabel="Approving…">
                Approve and publish
              </SubmitButton>
            </form>
          ) : null}
          <form action={linkAction}>
            <input type="hidden" name="inviteId" value={invite.id} />
            <SubmitButton small variant="secondary" pendingLabel="Making…">
              Copy link
            </SubmitButton>
          </form>
          <form action={mailAction} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="hidden" name="inviteId" value={invite.id} />
            <input type="hidden" name="contactName" value={choice.name} />
            <input
              name="to"
              type="email"
              required
              list={choice.all.length > 1 ? listId : undefined}
              defaultValue={choice.email}
              placeholder="partnerships@company.com"
              className="whova-input"
              style={{ width: 220 }}
              aria-label="Email the link to"
            />
            {choice.all.length > 1 ? (
              <datalist id={listId}>
                {choice.all.map((c) => (
                  <option key={c.email} value={c.email}>
                    {c.name || c.email}
                  </option>
                ))}
              </datalist>
            ) : null}
            <SubmitButton small variant="secondary" pendingLabel="Sending…">
              Email it
            </SubmitButton>
          </form>
          <form action={stopAction}>
            <input type="hidden" name="inviteId" value={invite.id} />
            <SubmitButton small variant="danger" pendingLabel="Stopping…">
              Stop link
            </SubmitButton>
          </form>
        </div>
      ) : null}
    </div>
  );
}

/** Onboarding for one sponsor that is already on the list. */
export function SponsorOnboardingPanel({
  sponsorId,
  invites,
  contactEmail,
  contactName,
  staff,
}: {
  sponsorId: string;
  invites: InviteView[];
  contactEmail?: string;
  contactName?: string;
  /** From `sponsorContacts`, so a sponsor with no contact email still prefills. */
  staff?: Contact[];
}) {
  const [state, action] = useActionState<LinkState, FormData>(inviteSponsorAction, {});
  return (
    <div>
      <FormBanner state={state} />
      {state.link ? <CopyLink link={state.link} /> : null}
      {invites.length === 0 ? (
        <p className="body-2" style={{ marginTop: 0 }}>
          Not invited yet. A link lets the sponsor fill in their own details on the KGC website. You review them
          before anything changes in the app.
        </p>
      ) : (
        invites.map((inv) => (
          <InviteRowView key={inv.id} invite={inv} contactEmail={contactEmail} contactName={contactName} staff={staff} />
        ))
      )}
      <form action={action} style={{ marginTop: 8 }}>
        <input type="hidden" name="id" value={sponsorId} />
        <SubmitButton small variant="secondary" pendingLabel="Making link…">
          {invites.length ? 'Invite to update details' : 'Invite sponsor'}
        </SubmitButton>
      </form>
    </div>
  );
}

/** Pending invites for companies that are not sponsors yet. */
export function PendingInvites({ invites }: { invites: (InviteView & { companyName: string })[] }) {
  return (
    <div>
      {invites.map((inv) => (
        <div key={inv.id}>
          <div style={{ fontSize: 14, marginTop: 6 }}>{inv.companyName}</div>
          <InviteRowView invite={inv} />
        </div>
      ))}
    </div>
  );
}

export function SponsorSessionsForm({
  sponsorId,
  sessions,
  sponsorNames,
}: {
  sponsorId: string;
  sessions: { id: string; title: string; when: string; sponsorId?: string }[];
  /** Other sponsors' names, to say when ticking moves a session away from them. */
  sponsorNames: Record<string, string>;
}) {
  const [state, action] = useActionState<FormState, FormData>(saveSponsorSessionsAction, {});
  const [filter, setFilter] = useState('');
  const shown = sessions.filter(
    (s) => s.sponsorId === sponsorId || !filter || s.title.toLowerCase().includes(filter.toLowerCase()),
  );
  return (
    <form action={action}>
      <input type="hidden" name="id" value={sponsorId} />
      <FormBanner state={state} />
      <input
        className="whova-input"
        placeholder="Find a session"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        style={{ width: 260, marginBottom: 8 }}
        aria-label="Find a session"
      />
      <div style={{ maxHeight: 260, overflowY: 'auto', border: '1px solid var(--hairline)', padding: 8 }}>
        {sessions.length === 0 ? <p className="muted">No sessions on the agenda yet.</p> : null}
        {sessions.map((s) => (
          <label
            key={s.id}
            className="whova-checkbox-label"
            style={{ display: shown.includes(s) ? 'flex' : 'none', gap: 8, padding: '3px 0' }}
          >
            <input
              className="whova-checkbox-input"
              type="checkbox"
              name="sessionIds"
              value={s.id}
              defaultChecked={s.sponsorId === sponsorId}
            />
            <span>
              {s.title} <span className="muted" style={{ fontSize: 11 }}>{s.when}</span>
              {s.sponsorId && s.sponsorId !== sponsorId ? (
                <span className="muted" style={{ fontSize: 11 }}>
                  {' '}
                  (now {sponsorNames[s.sponsorId] ?? s.sponsorId}; ticking moves it here)
                </span>
              ) : null}
            </span>
          </label>
        ))}
      </div>
      <FormActions>
        <SubmitButton small pendingLabel="Saving…">
          Save sessions
        </SubmitButton>
      </FormActions>
    </form>
  );
}

export function SponsorMessageForm({ sponsorId, disabled }: { sponsorId: string; disabled?: boolean }) {
  const [state, action] = useActionState<FormState, FormData>(postSponsorMessageAction, {});
  return (
    <form action={action}>
      <input type="hidden" name="id" value={sponsorId} />
      <FormBanner state={state} />
      <Field name="title" label="Title" required width="xl" maxLength={120} disabled={disabled} />
      <Textarea name="body" label="Message" required rows={3} maxLength={1000} disabled={disabled} />
      <FormActions>
        <SubmitButton small pendingLabel="Posting…" disabled={disabled}>
          Post message
        </SubmitButton>
      </FormActions>
    </form>
  );
}

export function ArchiveSponsorForm({ sponsorId, archived }: { sponsorId: string; archived: boolean }) {
  const [state, action] = useActionState<FormState, FormData>(archiveSponsorAction, {});
  return (
    <form action={action}>
      <input type="hidden" name="id" value={sponsorId} />
      <input type="hidden" name="archive" value={archived ? '0' : '1'} />
      <FormBanner state={state} />
      <p className="body-2" style={{ marginTop: 0 }}>
        {archived
          ? 'Archived: off the app and the website. Their leads, logo and history are kept.'
          : 'Takes them off the app and the website. Their leads, logo and history are kept, and you can restore them.'}
      </p>
      <SubmitButton small variant={archived ? 'secondary' : 'danger'} pendingLabel="Saving…">
        {archived ? 'Restore sponsor' : 'Archive sponsor'}
      </SubmitButton>
    </form>
  );
}
