import type { ReactNode } from 'react';
import type { LeadQualifier } from '@kgc/shared';
import { ArchiveSponsorForm, SponsorMessageForm, SponsorOnboardingPanel, SponsorSessionsForm, type InviteView } from './area-forms';
import { LeadSettingsForm } from './lead-forms';

/**
 * Everything under "Edit {sponsor}" after the main form: onboarding, sponsored
 * sessions, the sponsor message, lead questions and archive.
 *
 * ── One sponsor, one subtree (T619) ────────────────────────────────────────
 *
 * Switching `?edit=` is a client-side navigation, so without a key these forms
 * kept the typed text of the sponsor before (a message typed for AbbVie, sent
 * as Stardog). Giving each form the same `key={sponsor.id}` was worse: siblings
 * with one key confuse React, and the old sponsor's forms stayed on screen
 * beside the new ones. The page keys this whole component by sponsor instead,
 * once, so a switch replaces every form in it together. Kept free of data
 * fetching so `tests/dashboard-row-keys` can render it and switch sponsors.
 */
export function SponsorRecordSections({
  sponsor,
  onboarding,
  sessions,
  leadSettings,
  staffBlock,
  leadsBlock,
}: {
  sponsor: { id: string; name: string; archived: boolean; hidden: boolean };
  /** Null when self-onboarding is off. */
  onboarding: {
    invites: InviteView[];
    contactEmail?: string;
    contactName?: string;
    staff: { name: string; email: string }[];
  } | null;
  sessions: { choices: { id: string; title: string; when: string; sponsorId?: string }[]; sponsorNames: Record<string, string> };
  leadSettings: { qualifiers: LeadQualifier[]; tags: string[] };
  /** The booth staff table, rendered by the page. */
  staffBlock: ReactNode;
  /** The leads heading, export link and table, rendered by the page. */
  leadsBlock: ReactNode;
}) {
  return (
    <>
      {onboarding ? (
        <>
          <h2 className="section-header" style={{ marginTop: 28 }}>Onboarding</h2>
          <SponsorOnboardingPanel
            sponsorId={sponsor.id}
            invites={onboarding.invites}
            contactEmail={onboarding.contactEmail}
            contactName={onboarding.contactName}
            staff={onboarding.staff}
          />
        </>
      ) : null}

      <h2 className="section-header" style={{ marginTop: 28 }}>Sponsored sessions</h2>
      <p className="body-2" style={{ marginTop: 0 }}>
        Ticked sessions show &ldquo;Sponsored by {sponsor.name}&rdquo; with their logo on the agenda, the
        session screen and Watch.
      </p>
      <SponsorSessionsForm sponsorId={sponsor.id} sessions={sessions.choices} sponsorNames={sessions.sponsorNames} />

      <h2 className="section-header" style={{ marginTop: 28 }}>Sponsor message</h2>
      <p className="body-2" style={{ marginTop: 0 }}>
        A short message from {sponsor.name}. People with the app open see it as a banner at the top of the
        screen, once, and it stays in the announcements list. It is not sent as a push notification.
      </p>
      <SponsorMessageForm sponsorId={sponsor.id} disabled={sponsor.archived || sponsor.hidden} />

      <h2 className="section-header" style={{ marginTop: 28 }}>Lead retrieval</h2>
      <p className="body-2" style={{ marginTop: 0 }}>
        Booth staff scan attendee badges in the KGC app. Each scan is a lead for {sponsor.name}, with a
        rating, tags, a note and the answers to the questions below. The exhibitor lead desk on the
        website is separate and stays under Exhibitor Manager.
      </p>
      <h3 style={{ fontSize: 14 }}>Booth staff</h3>
      <p className="body-2" style={{ marginTop: 0 }}>
        Staff sign in to the KGC app with the address listed here to scan badges at the stand.
      </p>
      {staffBlock}

      <h3 style={{ fontSize: 14, marginTop: 20 }}>Questions for each lead</h3>
      <LeadSettingsForm sponsorId={sponsor.id} qualifiers={leadSettings.qualifiers} tags={leadSettings.tags} />

      {leadsBlock}

      <h2 className="section-header" style={{ marginTop: 28 }}>Archive</h2>
      <ArchiveSponsorForm sponsorId={sponsor.id} archived={sponsor.archived} />
    </>
  );
}
