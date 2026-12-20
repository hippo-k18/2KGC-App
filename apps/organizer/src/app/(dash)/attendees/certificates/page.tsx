import Link from 'next/link';
import { CERTIFICATE_RULE_LABEL, EVENT, planCertificates, TIME_ZONE, type CertificateTemplate } from '@kgc/shared';
import { requireOrganizer } from '@/lib/auth';
import { attendeeAttendance, formatHours } from '@/lib/attendance';
import { certificateFacts } from '@/lib/certificate-candidates';
import { listCertificates, listTemplates } from '@/lib/certificates';
import { listSurveys } from '@/lib/surveys';
import { DEFAULT_LIST_ID, listRegistrations, listStations, recentCheckIns } from '@/lib/checkin';
import { ROUTES } from '@/lib/nav';
import { Email, GapPanel, NotInputted, PageHeader, Panel, StatTiles, Table, Tag } from '../../ui';
import { PrintButton } from '../name-badges/print-button';
import { EmailCertificatesForm, TemplateForm } from './issue-form';

/** The calendar day in New York: an evening issue printed as tomorrow's date is wrong on paper. */
const eventDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(new Date(iso));

export const dynamic = 'force-dynamic';

/**
 * Attendees › Certificates.
 *
 * Attendance and continuing-education certificates, as Whova has them (T567):
 * templates with an issue rule, issued as pinned documents, which attendees
 * download as PDF from the app (Me > Certificates) or from the link Email
 * certificates sends them. The PDF is made by the website
 * (`apps/web/src/lib/certificate-pdf-core.ts`).
 *
 * ── Issue, then share ───────────────────────────────────────────────────────
 *
 * Issuing writes `certificates/{templateId}__{registrationId}` with the hours,
 * the sessions, the wording and the signatory copied in. Everything renders
 * from those documents rather than from live attendance, so a scan landing
 * afterwards cannot silently change what the paper in somebody's file says.
 * Re-issuing overwrites (one statement per person per template) and the audit
 * log keeps the count and the wording of every run. The printable sheet below
 * is kept for a desk that hands out paper.
 */
export default async function CertificatesPage() {
  await requireOrganizer();

  /**
   * One `where('eventId', '==', …)` per collection and no `orderBy` beside it:
   * a second field would need a composite index this repo does not declare, and
   * the emulator does not enforce indexes, so it would pass here and fail in
   * production with `failed-precondition`. Counting happens in memory.
   */
  const [registrations, stations, hours, issued, surveys] = await Promise.all([
    listRegistrations(),
    listStations(),
    attendeeAttendance(),
    listCertificates(),
    listSurveys(),
  ]);
  const templates = await listTemplates(issued);
  const facts = await certificateFacts(templates, hours);
  const qualifying = new Map(
    templates.map((t) => [t.id, planCertificates(t, facts.candidates, facts.tiers).length]),
  );
  const holders = new Map<string, boolean>();
  for (const c of issued) holders.set(c.registrationId, (holders.get(c.registrationId) ?? true) && Boolean(c.emailedAt));
  const notEmailed = [...holders.values()].filter((done) => !done).length;
  const ruleLine = (t: CertificateTemplate) =>
    t.rule === 'sessions'
      ? `${CERTIFICATE_RULE_LABEL.sessions}: at least ${t.minSessions ?? 1}`
      : t.rule === 'survey'
        ? `${CERTIFICATE_RULE_LABEL.survey}: ${surveys.find((s) => s.id === t.surveyId)?.title ?? 'none picked'}`
        : CERTIFICATE_RULE_LABEL.door;
  const rows = registrations.map((r) => r.row);
  const { total: attended } = await recentCheckIns(DEFAULT_LIST_ID, rows, stations);

  const active = rows.filter((r) => r.status === 'active');
  const totalMinutes = hours.rows.reduce((n, r) => n + r.minutes, 0);

  return (
    <>
      {/*
        Hiding everything else by visibility rather than `display: none` keeps
        the sheet's own layout intact — a display-none ancestor collapses the
        boxes and the certificates reflow mid-print. Same trick, and the same
        reason, as the badge sheet.
      */}
      <style>{`
        .cert-sheet { display: grid; gap: 24px; }
        .cert {
          border: 1px solid var(--hairline);
          border-radius: 6px;
          box-sizing: border-box;
          padding: 36px 40px;
          text-align: center;
        }
        .cert-logo { display: block; margin: 0 auto 14px; max-height: 64px; width: auto; }
        .cert-event { font-size: 13px; font-weight: 700; letter-spacing: 2px; text-transform: uppercase; }
        .cert-kind { font-size: 26px; font-weight: 500; margin-top: 10px; }
        .cert-name { font-size: 34px; font-weight: 600; margin: 18px 0 8px; overflow-wrap: anywhere; }
        .cert-statement { font-size: 15px; margin: 0 auto; max-width: 34em; }
        .cert-hours { font-size: 17px; font-weight: 600; margin-top: 14px; }
        .cert-sessions { font-size: 12px; margin: 8px auto 0; max-width: 40em; }
        .cert-foot { display: flex; gap: 24px; justify-content: space-between; margin-top: 32px; text-align: left; }
        .cert-sign { border-top: 1px solid #999; font-size: 12px; padding-top: 6px; min-width: 40%; }
        @media print {
          @page { margin: 0.5in; size: landscape; }
          body * { visibility: hidden; }
          .cert-sheet, .cert-sheet * { visibility: visible; }
          .cert-sheet { left: 0; position: absolute; top: 0; width: 100%; }
          .cert { break-after: page; border-color: #999; }
        }
      `}</style>

      <PageHeader
        title="Certificates"
        info={
          <>
            <strong>How attendees get them</strong>
            <p>
              Issued certificates appear in the app under Me &gt; Certificates as a PDF. Email
              certificates sends each holder a link to the same PDFs.
            </p>
            <p>
              Hours are each session&rsquo;s scheduled length. Only sessions with check-in opened
              count.
            </p>
          </>
        }
        tags={<Tag color="blue">{issued.length} issued</Tag>}
        actions={issued.length > 0 ? <PrintButton count={issued.length} label="certificate" /> : undefined}
        links={[
          <Link key="a" href={ROUTES.attendees}>
            Attendees
          </Link>,
          <Link key="c" href={ROUTES.checkIn}>
            Check-in
          </Link>,
          <Link key="s" href="/attendees/check-in-and-checkout/session-self-check-in">
            Room doors
          </Link>,
        ]}
      />

      <StatTiles
        tiles={[
          {
            label: 'In sessions',
            value: hours.rows.length,
            sub: `counted into a session · ${hours.tracked} of ${hours.live} rooms had a door`,
          },
          {
            label: 'Issued',
            value: issued.length,
            sub: `to ${holders.size} ${holders.size === 1 ? 'person' : 'people'} · ${notEmailed} not emailed`,
          },
          {
            label: 'Hours certified',
            value: totalMinutes > 0 ? formatHours(totalMinutes) : '—',
            sub: totalMinutes > 0 ? 'scheduled, across every attendee' : 'none yet',
          },
          {
            label: 'At the door only',
            value: Math.max(0, attended - hours.rows.length),
            sub: `of ${active.length} active registrations, no session hours`,
          },
        ]}
      />

      {templates.map((t) => (
        <Panel key={t.id}>
          <h2 className="section-header">
            {t.title}{' '}
            <Tag color={t.kind === 'ce' ? 'blue' : 'green'} small>
              {t.kind === 'ce' ? 'Continuing Education' : 'Attendance'}
            </Tag>
          </h2>
          <p className="body-2">
            {ruleLine(t)}
            {t.requiresTierId ? '. Continuing education units holders only' : ''}. {qualifying.get(t.id) ?? 0}{' '}
            {(qualifying.get(t.id) ?? 0) === 1 ? 'person qualifies' : 'people qualify'} now;{' '}
            {issued.filter((c) => c.templateId === t.id).length} issued.
          </p>
          <TemplateForm key={`TemplateForm:${t.id}`}
            template={t}
            surveys={surveys.map((s) => ({ id: s.id, title: s.title }))}
            qualifying={qualifying.get(t.id) ?? 0}
          />
        </Panel>
      ))}

      <Panel>
        <h2 className="section-header">Email certificates</h2>
        <EmailCertificatesForm pending={notEmailed} />
      </Panel>

      <Panel>
        <h2 className="section-header">Hours by attendee ({hours.rows.length})</h2>
        <div style={{ marginBottom: 10 }}>
          {hours.rows.length > 0 ? (
            <a href="/export/attendance-hours" className="whova-btn-main small" download>
              Download CSV
            </a>
          ) : null}
        </div>
        {hours.rows.length === 0 ? (
          <NotInputted
            what="session attendance"
            action={
              <Link className="btn btn-primary" href={ROUTES.checkIn}>
                Open a session door
              </Link>
            }
          />
        ) : (
          <Table
            cols={[
              { key: 'n', label: 'Attendee', className: 'cell-md' },
              { key: 't', label: 'Ticket', className: 'cell-sm' },
              { key: 'c', label: 'Sessions', className: 'cell-xs' },
              { key: 'h', label: 'Scheduled hours', className: 'cell-sm' },
              { key: 'i', label: 'Certificate', className: 'cell-fill' },
            ]}
            rows={hours.rows.map((r) => {
              const cert = issued.find((c) => c.registrationId === r.registration.id && c.kind === 'attendance');
              return [
                <span key="n">
                  <strong>{r.registration.name}</strong>
                  <div className="muted" style={{ fontSize: 12 }}>
                    <Email address={r.registration.email} />
                  </div>
                </span>,
                r.registration.ticketType ?? <span className="muted">—</span>,
                r.sessions.length,
                <strong key="h">{formatHours(r.minutes)}</strong>,
                cert ? (
                  <span key="i" style={{ fontSize: 12 }}>
                    <Tag color="green" small>
                      issued
                    </Tag>{' '}
                    {cert.issuedAt ? eventDay(cert.issuedAt) : ''}
                    {cert.minutes !== r.minutes ? (
                      /*
                        The certificate is a frozen statement, so a later scan
                        makes it stale rather than wrong. Saying which figure is
                        on the paper is the only way an organizer knows a
                        re-issue is needed.
                      */
                      <div className="muted">
                        issued at {formatHours(cert.minutes)}. Attendance has moved since
                      </div>
                    ) : null}
                  </span>
                ) : (
                  <span key="i" className="muted" style={{ fontSize: 12 }}>
                    not issued
                  </span>
                ),
              ];
            })}
          />
        )}
      </Panel>

      {issued.length > 0 ? (
        <Panel>
          <h2 className="section-header">Certificates to print ({issued.length})</h2>
          <p className="body-2">
            One per page, landscape. Printing takes every issued certificate. Use the browser&rsquo;s
            &ldquo;Save as PDF&rdquo; to get a file per run rather than a stack of paper.
          </p>
          <div className="cert-sheet">
            {issued.map((c) => (
              <div className="cert" key={c.id}>
                {/*
                  A plain `<img>` rather than `next/image`: this element is
                  printed, and the optimiser's srcset plus lazy loading are two
                  ways for a print job to render an empty box. Whatever is here
                  was pinned at issue time — either an uploaded logo's Firebase
                  Storage download URL, or `DEFAULT_LOGO_URL`, the bundled KGC
                  mark served from this app's own `public/`. It is read off the
                  document and never resolved again, so it is not a lookup.
                */}
                {c.logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className="cert-logo" src={c.logoUrl} alt="" />
                ) : null}
                <div className="cert-event">{EVENT.name}</div>
                <div className="cert-kind">{c.title}</div>
                <div className="cert-name">{c.name}</div>
                <p className="cert-statement">{c.statement}</p>
                {c.kind === 'ce' && c.ceMinutes ? (
                  <div className="cert-hours">Continuing education credit: {formatHours(c.ceMinutes)}</div>
                ) : c.minutes > 0 ? (
                  <div className="cert-hours">
                    {formatHours(c.minutes)} across {c.sessionTitles.length}{' '}
                    {c.sessionTitles.length === 1 ? 'session' : 'sessions'}
                  </div>
                ) : null}
                {c.sessionTitles.length > 0 ? (
                  <p className="cert-sessions muted">{c.sessionTitles.join(' · ')}</p>
                ) : null}
                <p className="cert-sessions muted">
                  Hours are the scheduled length of the sessions this attendee was counted into.
                </p>
                <div className="cert-foot">
                  <div className="cert-sign">
                    {c.signatoryName}
                    {c.signatoryRole ? (
                      <div className="muted">{c.signatoryRole}</div>
                    ) : null}
                  </div>
                  <div className="cert-sign" style={{ textAlign: 'right' }}>
                    Issued {c.issuedAt ? eventDay(c.issuedAt) : '—'}
                    <div className="muted">{EVENT.venue}</div>
                    <div className="muted">Certificate ID {c.certificateCode}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </Panel>
      ) : null}

      <GapPanel>
        <h2 className="section-header">Not built here</h2>
        <ul className="body-2" style={{ paddingLeft: 18 }}>
          <li>
            <strong>Time in the seat, as opposed to time at the door.</strong> Hours are the
            session&apos;s <em>scheduled</em> length. A departure is not recorded anywhere, so the
            number cannot be narrowed; closing this needs Checkout, an append-only movement log
            beside <code>checkIns</code> and a direction on the scanner.
          </li>
          <li>
            <strong>Coverage warnings.</strong> A session only has hours if somebody opened its
            door. Nothing warns an organizer at 17:00 that four of the day&apos;s rooms were never
            scanned, which is when it is still fixable.
          </li>
          <li>
            <strong>Names outside Western European letters.</strong> The PDF uses a standard font,
            so accents outside it are dropped and other scripts print as &ldquo;?&rdquo;. A bundled
            Unicode font would fix it.
          </li>
          <li>
            <strong>Issuing on its own.</strong> Whova can issue the moment a rule is met. Here an
            organizer presses Issue; nothing runs on a timer.
          </li>
        </ul>
      </GapPanel>
    </>
  );
}
