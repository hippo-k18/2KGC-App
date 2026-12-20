/* eslint-disable @next/next/no-img-element */
import Link from 'next/link';
import {
  LEAD_RATING_LABELS,
  ONBOARDING_LABELS,
  SPONSOR_SELF_ONBOARDING,
  TIME_ZONE,
  groupSponsorsByTier,
  leadTimestamp,
  staffEmailsOf,
  type LeadQualifier,
  type LeadRating,
  type SponsorLeadRow,
  type SponsorOnboardingStatus,
} from '@kgc/shared';
import { requireOrganizer } from '@/lib/auth';
import { getSponsor, listSponsors, type SponsorRow } from '@/lib/data';
import { eventTimeZone, sponsorTiers } from '@/lib/event';
import { getLeadSettings, listSponsorLeads, staffAppAccess } from '@/lib/sponsor-leads';
import { STAFF_APP_LABELS, type StaffAppStatus } from '@/lib/sponsor-leads-core';
import { isUploadedImageUrl } from '@/lib/uploads';
import { ROUTES } from '@/lib/nav';
import { getShareLink, linksWithoutASponsor, sponsorReport } from '@/lib/sponsor-report';
import {
  getSponsorContacts,
  listInvites,
  listSessionChoices,
  onboardingBySponsor,
  type InviteRow,
} from '@/lib/sponsor-admin';
import { Banner, Email, GapPanel, NotInputted, PageHeader, Panel, Table, Tabs, Tag } from '../../../ui';
import { LeadSettingsForm } from './lead-forms';
import { SponsorForm } from './sponsor-form';
import { SponsorImportForm } from './import-form';
import { SponsorReportView } from './report-view';
import {
  ArchiveSponsorForm,
  InviteNewSponsorForm,
  PendingInvites,
  SponsorMessageForm,
  SponsorOnboardingPanel,
  SponsorSessionsForm,
  type InviteView,
} from './area-forms';

/** "6 Dec 2026", in the event's time zone. */
function day(ms: number): string {
  return ms
    ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: TIME_ZONE }).format(ms)
    : '';
}

function inviteView(r: InviteRow, now: number): InviteView {
  return {
    id: r.id,
    status: r.status,
    invitedAt: day(r.invitedAtMs),
    invitedBy: r.invitedBy,
    expiresAt: day(r.expiresAt),
    expired: now > r.expiresAt,
    ...(r.submittedAtMs ? { submittedAt: day(r.submittedAtMs) } : {}),
    ...(r.approvedAtMs ? { approvedAt: day(r.approvedAtMs), approvedBy: r.approvedBy } : {}),
    ...(r.emailedTo ? { emailedTo: r.emailedTo } : {}),
    draft: r.draft,
  };
}

const STATUS_COLOR: Record<SponsorOnboardingStatus | 'none', 'grey' | 'blue' | 'orange' | 'green' | 'red'> = {
  none: 'grey',
  invited: 'blue',
  submitted: 'orange',
  approved: 'green',
  revoked: 'grey',
};

export const dynamic = 'force-dynamic';

/**
 * Content > Sponsor Center > Sponsor Manager.
 *
 * Not a table: tier group bars A grey band with the tier name… with ~80px
 * sponsor rows beneath, a 72×72 logo, then captioned fields whose labels sit
 * inside the row rather than in a header. The grouping *is* the information:
 * tier order drives three surfaces at once — this screen, the public sponsor
 * page and the app's People tab — and a flat sortable table hides the thing you
 * came to check.
 *
 * `<img>` rather than `next/image` on purpose: sponsor logos are remote files on
 * hosts we do not control and cannot enumerate in `next.config.ts`, and the
 * optimiser would either need a wildcard remote pattern (which is a fetch-any
 * proxy) or fail closed on the first new sponsor. The eslint rule is disabled
 * for that reason and no other.
 *
 * ── This screen used to be read-only, and said so ───────────────────────────
 *
 * Every one of `SponsorDoc`'s thirteen fields was written by `seed-demo.ts` and
 * by nothing else, on a screen that rendered a danger banner counting sponsors
 * with no logo and offered no way to set one. Both halves of that are now real:
 * the form below writes every field the app or the website reads, and the logo
 * goes to Firebase Storage through the shared upload path.
 */

function TierGroup({
  tier,
  rows,
  editing,
  onboarding,
}: {
  /** The tier's display name. */
  tier: string;
  rows: SponsorRow[];
  editing?: string;
  onboarding: Map<string, SponsorOnboardingStatus | 'none'>;
}) {
  return (
    <div
      style={{
        border: '1px solid var(--hairline)',
        borderRadius: 4,
        marginBottom: 14,
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          alignItems: 'center',
          background: 'var(--surface-alt)',
          borderBottom: '1px solid var(--hairline)',
          display: 'flex',
          gap: 10,
          padding: '8px 12px',
        }}
      >
        <strong>{tier}</strong>
        <Tag color="blue">{rows.length}</Tag>
        <span style={{ flex: 1 }} />
        {/* Tiers are added, renamed and reordered on Sponsor Tiering. */}
        <Link
          className="row-link"
          href="/content/sponsor-center/sponsor-tiering"
          style={{ fontSize: 11 }}
        >
          Edit tiers
        </Link>
      </div>

      {rows.map((s) => (
        <div
          key={s.id}
          style={{
            alignItems: 'center',
            background: editing === s.id ? 'var(--surface-alt)' : undefined,
            borderBottom: '1px solid var(--hairline)',
            display: 'flex',
            gap: 16,
            minHeight: 80,
            padding: '10px 12px',
          }}
        >
          <div
            style={{
              alignItems: 'center',
              background: '#fff',
              border: '1px solid var(--hairline)',
              borderRadius: 3,
              display: 'flex',
              flex: 'none',
              height: 72,
              justifyContent: 'center',
              overflow: 'hidden',
              width: 72,
            }}
          >
            {s.logoURL ? (
              <img
                src={s.logoURL}
                alt=""
                style={{ maxHeight: 64, maxWidth: 64, objectFit: 'contain' }}
              />
            ) : (
              <span className="muted" style={{ fontSize: 11, textAlign: 'center' }}>
                no logo
              </span>
            )}
          </div>

          {/* A 180px basis so the contact, booth and offers wrap under the name on a phone. */}
          <div style={{ flex: '1 1 180px', minWidth: 0 }}>
            <div className="muted" style={{ fontSize: 11 }}>
              Sponsor
            </div>
            {s.website ? (
              <a href={s.website} target="_blank" rel="noreferrer" style={{ fontSize: 15 }}>
                {s.name}
              </a>
            ) : (
              <span style={{ fontSize: 15 }}>{s.name}</span>
            )}
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 3 }}>
              {s.exhibitor ? <Tag color="purple" small>Exhibitor</Tag> : null}
              {s.archived ? <Tag color="red" small>Archived</Tag> : s.hidden ? <Tag color="grey" small>Hidden</Tag> : null}
              {(() => {
                const st = onboarding.get(s.id) ?? 'none';
                return st === 'none' ? null : (
                  <Tag color={STATUS_COLOR[st]} fill="outline" small>
                    {ONBOARDING_LABELS[st]}
                  </Tag>
                );
              })()}
            </div>
            {/*
              Where the logo comes from, said on the row.

              A number of these are still hotlinked to a third-party CDN, which
              this project neither controls nor pays for. The distinction is
              invisible in the thumbnail and is the single most useful thing
              this screen can tell an organizer, because the remedy — replace
              it with an upload — is now one click away on the same row.
            */}
            {s.logoURL && !isSelfHosted(s.logoURL) ? (
              <div className="muted" style={{ fontSize: 11 }}>
                linked from {hostOf(s.logoURL)}
              </div>
            ) : null}
          </div>

          <div style={{ width: 170 }}>
            <div className="muted" style={{ fontSize: 11 }}>
              Main contact
            </div>
            <div style={{ fontSize: 13 }}>
              {s.contactEmail ? (
                <>
                  {s.contactName || <Email address={s.contactEmail} />}
                  <div className="muted" style={{ fontSize: 11 }}>
                    <Email address={s.contactEmail} />
                  </div>
                </>
              ) : (
                <Tag color="orange" fill="outline" small>
                  none. Cannot be messaged
                </Tag>
              )}
            </div>
          </div>

          <div style={{ width: 90 }}>
            <div className="muted" style={{ fontSize: 11 }}>
              Booth
            </div>
            <div style={{ fontSize: 14 }}>
              {s.boothLocation ?? <span className="muted" style={{ fontSize: 12 }}>not set</span>}
            </div>
          </div>

          <div style={{ width: 80 }}>
            <div className="muted" style={{ fontSize: 11 }}>
              Offers
            </div>
            <div style={{ fontSize: 14 }}>{s.offerCount}</div>
          </div>

          <div
            className="row-actions-col"
            style={{ display: 'flex', flexDirection: 'column', gap: 4, width: 60 }}
          >
            <Link href={`?edit=${s.id}`} style={{ fontSize: 12 }}>
              Edit
            </Link>
            <Link href={`?report=${s.id}`} style={{ fontSize: 12 }}>
              Report
            </Link>
          </div>
        </div>
      ))}
    </div>
  );
}

/** `https://cdn.example.com/a.png` → `cdn.example.com`. Never throws. */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return 'an unknown host';
  }
}

/**
 * Is this logo stored by us, rather than borrowed from someone else's CDN?
 *
 * `isUploadedImageUrl()` answers that for the deployed bucket and only for the
 * deployed bucket — it matches on `firebasestorage.googleapis.com` exactly,
 * because that host is what `firestore.rules` and `mirror-directory.ts` both
 * require. Against the Storage emulator an upload comes back on `127.0.0.1`,
 * which is equally ours; without this the screen would greet a freshly uploaded
 * logo with a warning banner about third-party hotlinking on every local run.
 */
function isSelfHosted(url: string): boolean {
  if (isUploadedImageUrl(url)) return true;
  const host = hostOf(url);
  return host === '127.0.0.1' || host === 'localhost' || host === '0.0.0.0';
}

const RATING_COLOR: Record<LeadRating, 'red' | 'orange' | 'blue'> = { hot: 'red', warm: 'orange', cold: 'blue' };
const STAFF_APP_COLOR: Record<StaffAppStatus, 'green' | 'orange' | 'grey'> = {
  scanning: 'green',
  account: 'orange',
  none: 'grey',
};

/** Booth staff and whether each can scan yet (T563). `access` is null when Auth was not asked. */
function StaffAppTable({
  staff,
  access,
}: {
  staff: { name: string; email: string; role?: string }[];
  access: Record<string, StaffAppStatus> | null;
}) {
  if (!staff.length) {
    return (
      <p className="muted" style={{ fontSize: 12 }}>
        No staff yet. Add them under Staff in the form above.
      </p>
    );
  }
  return (
    <Table
      cols={[
        { key: 'n', label: 'Name', className: 'cell-md' },
        { key: 'e', label: 'Email', className: 'cell-fill' },
        ...(access ? [{ key: 'a', label: 'KGC app', className: 'cell-md' }] : []),
      ]}
      rows={staff.map((p) => {
        const st = access?.[p.email.trim().toLowerCase()] ?? 'none';
        return [
          p.name,
          p.email,
          ...(access
            ? [
                <Tag key="a" color={STAFF_APP_COLOR[st]} fill="outline" small>
                  {STAFF_APP_LABELS[st]}
                </Tag>,
              ]
            : []),
        ];
      })}
    />
  );
}

/** Every lead this sponsor's staff scanned, newest first, a column per question. */
function LeadsTable({
  leads,
  qualifiers,
  timeZone,
}: {
  leads: SponsorLeadRow[];
  qualifiers: LeadQualifier[];
  timeZone: string;
}) {
  return (
    <Table
      cols={[
        { key: 'name', label: 'Name', className: 'cell-md' },
        { key: 'company', label: 'Company', className: 'cell-sm' },
        { key: 'title', label: 'Title', className: 'cell-sm' },
        { key: 'email', label: 'Email', className: 'cell-md' },
        { key: 'rating', label: 'Rating', className: 'cell-sm' },
        { key: 'tags', label: 'Tags', className: 'cell-sm' },
        ...qualifiers.map((q) => ({ key: `q-${q.id}`, label: q.label, className: 'cell-sm' })),
        { key: 'note', label: 'Note', className: 'cell-md' },
        { key: 'by', label: 'Scanned by', className: 'cell-sm' },
        { key: 'at', label: `Scanned (${timeZone})`, className: 'cell-sm' },
      ]}
      empty={<span className="muted">No leads yet. They appear here as staff scan badges in the app.</span>}
      rows={leads.map((r) => [
        r.name,
        r.company ?? '',
        r.title ?? '',
        r.email,
        r.rating ? (
          <Tag key="r" color={RATING_COLOR[r.rating]} small>
            {LEAD_RATING_LABELS[r.rating]}
          </Tag>
        ) : (
          ''
        ),
        (r.tags ?? []).join(', '),
        ...qualifiers.map((q) => r.answers?.[q.id] ?? ''),
        r.note ?? '',
        r.scannedByName ?? r.scannedByEmail ?? '',
        leadTimestamp(r.scannedAtMs, timeZone),
      ])}
    />
  );
}

export default async function SponsorManagerPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; edit?: string; new?: string; report?: string; archived?: string; invite?: string; approved?: string }>;
}) {
  await requireOrganizer();
  const now = Date.now();
  const sp = await searchParams;
  const editId = typeof sp.edit === 'string' ? sp.edit : undefined;
  const reportId = typeof sp.report === 'string' ? sp.report : undefined;
  const creating = typeof sp.new === 'string';
  const importing = sp.tab === 'import';
  /*
   * T551: with sponsor self-onboarding off (`SPONSOR_SELF_ONBOARDING` in
   * `@kgc/shared`), this screen shows no invite button, no onboarding panel,
   * no status tags and no draft review, and `?invite=1` is the plain list.
   * The team fills in every field on the sponsor's own form instead.
   */
  const selfOnboarding = SPONSOR_SELF_ONBOARDING;
  const inviting = selfOnboarding && typeof sp.invite === 'string';
  const showArchived = sp.archived === '1';
  const justApproved = sp.approved === 'new' || sp.approved === '1' ? sp.approved : null;

  const report = reportId ? await sponsorReport(reportId) : null;
  const strayLinks = report ? await linksWithoutASponsor() : [];
  const shareLink = report ? await getShareLink(report.id) : null;

  const everyone = await listSponsors({ includeArchived: true });
  const archivedCount = everyone.filter((s) => s.archived).length;
  const sponsors = everyone.filter((s) => s.archived === showArchived);
  const editing = editId ? await getSponsor(editId) : null;
  const showForm = creating || Boolean(editing);
  const invites = selfOnboarding ? await listInvites() : [];
  const onboarding = onboardingBySponsor(invites);
  const sponsorIds = new Set(everyone.map((s) => s.id));
  const pendingNew = invites.filter((i) => !sponsorIds.has(i.sponsorId) && i.status !== 'revoked');
  const contactsDoc = editing ? await getSponsorContacts(editing.id) : null;
  const staff = contactsDoc?.staff ?? [];
  const requests = {
    ...(contactsDoc?.boothNeeds ? { boothNeeds: contactsDoc.boothNeeds } : {}),
    ...(contactsDoc?.sessionTitle ? { sessionTitle: contactsDoc.sessionTitle } : {}),
  };
  const sessionChoices = editing ? await listSessionChoices() : [];
  // T563: lead retrieval, on the sponsor's own page only.
  const [leadSettings, leads, staffAccess, timeZone] = editing
    ? await Promise.all([
        getLeadSettings(editing.id),
        listSponsorLeads(editing.id),
        staffAppAccess(editing.id, staffEmailsOf(staff)),
        eventTimeZone(),
      ])
    : [null, [], null, TIME_ZONE];
  const sponsorNames = Object.fromEntries(everyone.map((s) => [s.id, s.name]));
  /*
   * The form is a client component and `createdAt` / `updatedAt` are Firestore
   * `Timestamp` instances, which React refuses to serialise. The form reads
   * neither, so they are left behind here.
   */
  let formValues: Omit<NonNullable<typeof editing>, 'createdAt' | 'updatedAt'> | undefined;
  if (editing) {
    formValues = { ...editing };
    delete (formValues as { createdAt?: unknown }).createdAt;
    delete (formValues as { updatedAt?: unknown }).updatedAt;
    delete (formValues as { archivedAt?: unknown }).archivedAt;
  }

  const tiers = await sponsorTiers();
  const byTier = groupSponsorsByTier(tiers, sponsors).map((g) => ({
    id: g.tier.id,
    tier: g.tier.name,
    rows: g.sponsors,
  }));

  const missingLogo = sponsors.filter((s) => !s.hasLogo).length;
  const hotlinked = sponsors.filter((s) => s.logoURL && !isSelfHosted(s.logoURL)).length;
  const unreachable = sponsors.filter((s) => !s.contactEmail).length;
  const missingBooth = sponsors.filter((s) => !s.boothLocation).length;

  return (
    <>
      <PageHeader
        title="Sponsor Manager"
        tags={<Tag color="blue">{sponsors.length} sponsors</Tag>}
        actions={
          showForm || importing || reportId || inviting ? (
            <Link href={ROUTES.sponsorManager} className="whova-btn-main secondary">
              Back to list
            </Link>
          ) : (
            <span style={{ display: 'flex', gap: 8 }}>
              {selfOnboarding ? (
                <Link href="?invite=1" className="whova-btn-main secondary">
                  Invite sponsor
                </Link>
              ) : null}
              <Link href="?new=1" className="whova-btn-main primary">
                + Add sponsor
              </Link>
            </span>
          )
        }
        links={[
          <Link key="sc" href="/content/sponsor-center">
            Sponsor Center
          </Link>,
          <Link key="st" href="/content/sponsor-center/sponsor-tiering">
            Sponsor Tiering
          </Link>,
        ]}
      />

      <Panel>
        <Tabs
          tabs={[
            { label: '☰ Sponsors List', href: '?', active: !importing && sp.tab !== 'reminder' },
            { label: '⇪ Import from a spreadsheet', href: '?tab=import', active: importing },
            {
              label: '✉ Sponsor Profile Reminder',
              href: '?tab=reminder',
              active: sp.tab === 'reminder',
            },
          ]}
        />

        {report ? (
          <SponsorReportView report={report} strays={strayLinks} share={shareLink} />
        ) : reportId ? (
          <p className="body-2" style={{ marginTop: 12 }}>
            That sponsor is no longer on the list. <Link href={ROUTES.sponsorManager}>Back to the list</Link>.
          </p>
        ) : sp.tab === 'reminder' ? (
          /*
            The reminder *is* a send, and the send exists: Message Sponsors
            resolves the two segments this tab would chase — a missing logo and
            an unassigned booth — over the same sender and the same per-recipient
            `emailLog`. A second compose box here would be a second place to fix
            the day the send guards change, so this tab routes to the one that
            works rather than reimplementing it.
          */
          <div style={{ marginTop: 12 }}>
            <h2 style={{ fontSize: 15, marginTop: 0 }}>Chase a sponsor profile</h2>
            <p className="body-2">
              A reminder is an email to the sponsors missing something. Both segments are on{' '}
              <Link href={ROUTES.messageSponsors}>Message Sponsors</Link>, which shows every address
              before it sends.
            </p>
            <div className="toolbar">
              <Link className="btn btn-primary" href={`${ROUTES.messageSponsors}?segment=no-logo`}>
                Chase a missing logo ({missingLogo})
              </Link>
              <Link className="btn btn-default" href={`${ROUTES.messageSponsors}?segment=no-booth`}>
                Chase an unassigned booth ({missingBooth})
              </Link>
            </div>
          </div>
        ) : importing ? (
          <SponsorImportForm />
        ) : inviting ? (
          <>
            <h2 style={{ fontSize: 15, marginTop: 0 }}>Invite a new sponsor</h2>
            <InviteNewSponsorForm tiers={tiers} />
            {pendingNew.length ? (
              <>
                <h2 style={{ fontSize: 15, marginTop: 24 }}>Waiting on new sponsors ({pendingNew.length})</h2>
                <PendingInvites
                  invites={pendingNew.map((r) => ({ ...inviteView(r, now), companyName: r.companyName }))}
                />
              </>
            ) : null}
          </>
        ) : showForm ? (
          <>
            {editing && justApproved ? (
              <Banner kind="success">
                <span role="status">
                  {justApproved === 'new' ? 'Approved and added' : 'Approved'}: {editing.name}.{' '}
                  {editing.hidden || editing.archivedAt
                    ? 'It stays hidden until you tick "Show in the app and on the website".'
                    : 'It is in the app and on the website now.'}
                </span>
              </Banner>
            ) : null}
            <h2 style={{ fontSize: 15, marginTop: 0 }}>
              {editing ? `Edit ${editing.name}` : 'New sponsor'}
            </h2>
            <SponsorForm key={formValues?.id ?? 'new'} existing={formValues} tiers={tiers} staff={staff} requests={requests} />
            {editing ? (
              <>
                {selfOnboarding ? (
                  <>
                    <h2 className="section-header" style={{ marginTop: 28 }}>Onboarding</h2>
                    <SponsorOnboardingPanel key={editing.id}
                      sponsorId={editing.id}
                      invites={invites.filter((i) => i.sponsorId === editing.id).map((r) => inviteView(r, now))}
                      contactEmail={editing.contactEmail}
                      contactName={editing.contactName}
                      staff={staff.map((p) => ({ name: p.name, email: p.email }))}
                    />
                  </>
                ) : null}

                <h2 className="section-header" style={{ marginTop: 28 }}>Sponsored sessions</h2>
                <p className="body-2" style={{ marginTop: 0 }}>
                  Ticked sessions show &ldquo;Sponsored by {editing.name}&rdquo; with their logo on the agenda, the
                  session screen and Watch.
                </p>
                <SponsorSessionsForm key={editing.id} sponsorId={editing.id} sessions={sessionChoices} sponsorNames={sponsorNames} />

                <h2 className="section-header" style={{ marginTop: 28 }}>Sponsor message</h2>
                <p className="body-2" style={{ marginTop: 0 }}>
                  A short message from {editing.name}. People with the app open see it as a banner at the top of the
                  screen, once, and it stays in the announcements list. It is not sent as a push notification.
                </p>
                <SponsorMessageForm key={editing.id} sponsorId={editing.id} disabled={Boolean(editing.archivedAt || editing.hidden)} />

                <h2 className="section-header" style={{ marginTop: 28 }}>Lead retrieval</h2>
                <p className="body-2" style={{ marginTop: 0 }}>
                  Booth staff scan attendee badges in the KGC app. Each scan is a lead for {editing.name}, with a
                  rating, tags, a note and the answers to the questions below. The exhibitor lead desk on the
                  website is separate and stays under Exhibitor Manager.
                </p>
                <h3 style={{ fontSize: 14 }}>Booth staff</h3>
                <p className="body-2" style={{ marginTop: 0 }}>
                  Staff sign in to the KGC app with the address listed here to scan badges at the stand.
                </p>
                <StaffAppTable staff={staff} access={staffAccess} />

                <h3 style={{ fontSize: 14, marginTop: 20 }}>Questions for each lead</h3>
                <LeadSettingsForm key={editing.id}
                  sponsorId={editing.id}
                  qualifiers={leadSettings?.qualifiers ?? []}
                  tags={leadSettings?.tags ?? []}
                />

                <h3 style={{ fontSize: 14, marginTop: 20 }}>
                  Leads <Tag color="blue">{leads.length}</Tag>
                </h3>
                {leads.length ? (
                  <div className="toolbar">
                    {/* A plain anchor: `/export/sponsor-leads` answers with a file, not a page. */}
                    <a
                      href={`/export/sponsor-leads?sponsor=${encodeURIComponent(editing.id)}`}
                      className="btn btn-default"
                      download
                    >
                      Download leads (CSV)
                    </a>
                  </div>
                ) : null}
                <LeadsTable leads={leads} qualifiers={leadSettings?.qualifiers ?? []} timeZone={timeZone} />

                <h2 className="section-header" style={{ marginTop: 28 }}>Archive</h2>
                <ArchiveSponsorForm key={editing.id} sponsorId={editing.id} archived={Boolean(editing.archivedAt)} />
              </>
            ) : null}
          </>
        ) : (
          <>
            <p className="body-2" style={{ marginTop: 0 }}>
              {showArchived ? `${sponsors.length} archived` : `${sponsors.length} sponsors`} across {byTier.length}{' '}
              {byTier.length === 1 ? 'tier' : 'tiers'}. A sponsor with a booth shows an Exhibitor tag in the app.{' '}
              {showArchived ? (
                <Link href="?">Back to current sponsors</Link>
              ) : archivedCount ? (
                <Link href="?archived=1">Show archived ({archivedCount})</Link>
              ) : null}
            </p>
            {selfOnboarding && !showArchived && pendingNew.length ? (
              <Banner kind="info">
                {pendingNew.length} {pendingNew.length === 1 ? 'new sponsor is' : 'new sponsors are'} onboarding.{' '}
                <Link href="?invite=1">See their forms</Link>.
              </Banner>
            ) : null}

            {/*
              No Import and no Add sponsor here. Both were a second copy of a
              control already on screen: the tab strip directly above carries
              "Import from a spreadsheet", about sixty pixels up, and the page
              header carries "+ Add sponsor". Two ways to reach one screen,
              side by side, read as two different screens.
            */}
            <div className="toolbar">
              {/*
                A plain anchor with `download`, not a `Link` and not a menu.

                `/export/sponsors` is a route handler that answers with a CSV and
                a `Content-Disposition` header; `next/link` would try to treat it
                as a page. The export itself already existed — `lib/exports.ts`
                registers it and serves name, tier, booth, website and contact —
                behind a disabled button, which is the failure mode this
                dashboard's own gap-note flag was invented to prevent.

                Leads are downloaded one sponsor at a time, from that
                sponsor's own page (Lead retrieval), because each file goes to
                that sponsor and nobody else.
              */}
              <a href="/export/sponsors" className="btn btn-default" download>
                Export sponsors to CSV
              </a>
            </div>

            {missingLogo > 0 ? (
              <Banner kind="danger">
                <strong>
                  {missingLogo} of {sponsors.length} sponsors have no logo.
                </strong>{' '}
                The app and the public sponsor page show their name instead. Open one and upload
                it.
              </Banner>
            ) : null}

            {hotlinked > 0 ? (
              <Banner kind="warning">
                <strong>{hotlinked} logos are linked from another website</strong> and not stored
                here. If that site removes them they disappear from the app and this screen. Upload
                a copy on the sponsor&rsquo;s form to fix it.
              </Banner>
            ) : null}

            {byTier.length === 0 ? (
              <NotInputted
                what="sponsors"
                action={
                  <Link href="?new=1" className="whova-btn-main secondary">
                    Add the first one
                  </Link>
                }
              />
            ) : (
              byTier.map(({ id, tier, rows }) => (
                <TierGroup key={id} tier={tier} rows={rows} editing={editId} onboarding={onboarding} />
              ))
            )}

            {unreachable > 0 ? (
              <p className="muted" style={{ fontSize: 12 }}>
                {unreachable} {unreachable === 1 ? 'sponsor has' : 'sponsors have'} no contact
                email, so <Link href={ROUTES.messageSponsors}>Message Sponsors</Link> cannot reach
                them.
              </p>
            ) : null}
          </>
        )}
      </Panel>

      <GapPanel>
        <h2 className="section-header">Not built here</h2>
        <ul className="body-2" style={{ paddingLeft: 18 }}>
          <li>
            <strong>Downloads.</strong> <code>SponsorDoc.downloads</code> is modelled and no
            surface renders it — not the app&rsquo;s sponsor screen, not the website. It has no
            control here for that reason: it would write data nobody could ever see. The app screen
            already has an offers section to copy, so this is a small app change first and a
            textarea second.
          </li>
          <li>
            <strong>Lead retrieval is per sponsor, not for every sponsor at once.</strong> Booth
            staff scan badges in the KGC app and the website writes each lead to{' '}
            <code>sponsors/&#123;id&#125;/leads</code>; each sponsor&rsquo;s page lists them and
            downloads them. There is no combined file of every sponsor&rsquo;s leads. The
            exhibitor lead desk on the website (exhibitor links) is a separate list under
            Exhibitor Manager.
          </li>
          <li>
            <strong>The website can shadow an uploaded logo.</strong>{' '}
            <code>apps/web/src/lib/data.ts</code> keeps a hand-written list of eighteen slugs it
            self-hosts under <code>public/kgc/sponsors/</code>, and it prefers that file over
            whatever Firestore holds. So uploading a new logo for one of those eighteen changes the
            app and this screen and <em>not</em> the public page. Removing a slug from that list is
            what hands control back to this form.
          </li>
        </ul>
      </GapPanel>
    </>
  );
}
