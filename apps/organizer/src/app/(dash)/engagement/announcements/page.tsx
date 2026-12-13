import Link from 'next/link';
import type { AnnouncementAudience } from '@kgc/shared';
import { emailEnabled } from '@kgc/scripts/src/lib/email';
import { requireOrganizer } from '@/lib/auth';
import { attendeeCategories } from '@/lib/attendee-categories';
import { listAnnouncements } from '@/lib/data';
import { db } from '@/lib/firestore';
import { audienceMembers, audienceRecipients } from '@/lib/announcement-core';
import { listQueue, loadAudienceRows, type QueueRow } from '@/lib/announcement-delivery';
import type { AttendeeRow } from '@/lib/attendees-core';
import { segmentFamilies } from '@/lib/segments-core';
import { stampOfMillis } from '@/lib/time-core';
import { NotInputted, PER_PAGE, PageHeader, Pagination, Panel, Table, Tag, listParams, paginate, sortRows } from '../../ui';
import { AnnouncementForm, type AudienceChoices, type AudienceOption, type DraftValues } from './announcement-form';
import { deleteDraftAction, unscheduleAction } from './actions';

export const dynamic = 'force-dynamic';

/**
 * Engagement > Announcements.
 *
 * Whova's page is compose over a Drafts table and a Sent table, with
 * recipients by ticket type, category or segment, push and a three-way email
 * choice, and a scheduled send. Since T569 all of that is here:
 *
 * - Everyone: `announcements/{id}`, which every app build already shows.
 * - A smaller group: a notice to each app account in it, so nobody outside
 *   the group can read it (`lib/announcement-delivery.ts`).
 * - Push: through `lib/push.ts`. A push to a smaller group waits for the
 *   per-device sender (T562); until then the result line says it was not sent.
 * - Email: through the background bulk sender, with a confirmation code.
 * - Scheduled: sent by the droplet's `kgc-announce-cron.timer`.
 *
 * Compose is inline rather than in Whova's modal: it is the main thing the
 * page does, and a modal would be a click in front of it.
 */

/** "Aug 27, 6:03 PM" in the event's time zone. */
function formatWhen(ms: number | null): string {
  if (ms === null) return '';
  const stamp = stampOfMillis(ms);
  if (!stamp) return '';
  const [day, clock] = stamp.split(' ');
  const [, mo, d] = day.split('-').map(Number);
  const [h, mi] = clock.split(':').map(Number);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[mo - 1]} ${d}, ${h % 12 === 0 ? 12 : h % 12}:${String(mi).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

function option(
  value: string,
  label: string,
  audience: AnnouncementAudience,
  rows: AttendeeRow[],
  listed: Set<string>,
): AudienceOption {
  const members = audienceMembers(audience, rows, listed);
  return {
    value,
    label,
    app: audienceRecipients(members, 'none').appUids.length,
    emailAll: audienceRecipients(members, 'all').emails.length,
    emailNoApp: audienceRecipients(members, 'no-app').emails.length,
  };
}

function draftValues(row: QueueRow): DraftValues {
  const a = row.doc.audience;
  return {
    id: row.id,
    title: row.doc.title,
    body: row.doc.body,
    recipients: a.kind,
    ticketTypes: a.kind === 'tickets' ? a.ticketTypes : [],
    categoryIds: a.kind === 'categories' ? a.categoryIds : [],
    segment: a.kind === 'segment' ? a.segment : '',
    push: row.doc.push,
    email: row.doc.email,
  };
}

interface SentRow {
  id: string;
  title: string;
  body: string;
  to: string;
  whenMs: number | null;
  push: boolean;
  email: string;
  status: string;
  note: string;
}

export default async function AnnouncementsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireOrganizer();
  const sp = await searchParams;
  const { page, sort, baseParams } = listParams(sp);
  const editId = typeof sp.edit === 'string' ? sp.edit : undefined;

  const [wall, queue, { rows, listed }, { categories }] = await Promise.all([
    listAnnouncements(200),
    listQueue(db()),
    loadAudienceRows(db()),
    attendeeCategories(),
  ]);

  // ── What the form can target, each counted ────────────────────────────────
  const ticketNames = [...new Set(rows.map((r) => r.ticketType).filter((t): t is string => Boolean(t)))].sort();
  const choices: AudienceChoices = {
    everyone: option('everyone', 'Everyone in the app', { kind: 'everyone' }, rows, listed),
    tickets: ticketNames.map((t) => option(t, t, { kind: 'tickets', ticketTypes: [t] }, rows, listed)),
    categories: categories.map((c) => option(c.id, c.name, { kind: 'categories', categoryIds: [c.id] }, rows, listed)),
    segments: segmentFamilies(rows, listed)
      .filter((f) => f.id !== 'ticket')
      .map((f) => ({
        family: f.title,
        options: f.segments.map((s) => option(s.key, s.label, { kind: 'segment', segment: s.key }, rows, listed)),
      })),
  };

  const drafts = queue.filter((q) => q.doc.status === 'draft' || q.doc.status === 'failed');
  const scheduled = queue
    .filter((q) => q.doc.status === 'scheduled')
    .sort((a, b) => (a.sendAtMs ?? 0) - (b.sendAtMs ?? 0));
  const editing = editId ? drafts.find((d) => d.id === editId) : undefined;

  // ── Sent: everything from the queue, plus announcements written before it ──
  const queued = new Set(queue.map((q) => q.id));
  const sentRows: SentRow[] = [
    ...queue
      .filter((q) => q.doc.status === 'sent' || q.doc.status === 'sending')
      .map((q) => ({
        id: q.id,
        title: q.doc.title,
        body: q.doc.body,
        to:
          q.doc.audience.kind === 'everyone'
            ? 'Everyone in the app'
            : `${q.doc.audienceLabel} (${q.doc.recipients?.app ?? 0} in the app)`,
        whenMs: q.sentAtMs,
        push: q.doc.push,
        email:
          q.doc.email === 'none'
            ? 'no'
            : q.doc.emailNote
              ? 'not sent'
              : `${q.doc.recipients?.email ?? 0} ${q.doc.recipients?.email === 1 ? 'address' : 'addresses'}`,
        status: q.doc.status,
        note: [q.doc.pushNote, q.doc.emailNote, q.doc.error].filter(Boolean).join(' '),
      })),
    ...wall
      .filter((a) => !queued.has(a.id))
      .map((a) => ({
        id: a.id,
        title: a.title,
        body: a.body,
        to: 'Everyone in the app',
        whenMs: a.createdAt ? Date.parse(a.createdAt) : null,
        push: a.push,
        email: 'no',
        status: 'sent',
        note: '',
      })),
  ];
  const sent = sortRows(sentRows, sort.by ?? 'when', sort.by ? sort.dir : 'desc', {
    subject: (a) => a.title,
    when: (a) => a.whenMs ?? 0,
  });
  const pageRows = paginate(sent, page, PER_PAGE);

  return (
    <>
      <PageHeader
        title="Announcements"
        info={
          <>
            <strong>Who sees it</strong>
            <p>
              Sent to everyone, it is on every attendee&rsquo;s home screen and in the announcements
              list. Sent to a ticket type, category or segment, only the people in that group see it,
              worked out when it goes out.
            </p>
            <p>Scheduled announcements go out at the time you choose, New York time.</p>
          </>
        }
        links={[
          <Link key="e" href="/engagement">
            Engagement
          </Link>,
          <Link key="s" href="/attendees/segments">
            Segments
          </Link>,
          <Link key="em" href="/virtual-and-hybrid/logistics-management/emergency-manager">
            Emergency Manager
          </Link>,
          <span key="n" className="muted">
            {sent.length} sent
          </span>,
        ]}
      />

      <Panel>
        <h2 className="section-header">{editing ? `Edit draft “${editing.doc.title}”` : 'New announcement'}</h2>
        {editing ? (
          <p className="muted" style={{ marginTop: -6 }}>
            <Link href="/engagement/announcements">Start a new one instead</Link>
          </p>
        ) : null}
        <AnnouncementForm
          key={editing?.id ?? 'new'}
          choices={choices}
          draft={editing ? draftValues(editing) : undefined}
          emailReady={emailEnabled()}
        />
      </Panel>

      <Panel>
        <h2 className="section-header">Scheduled</h2>
        <Table
          cols={[
            { key: 's', label: 'Subject', className: 'cell-fill' },
            { key: 't', label: 'Sent to', className: 'cell-mdsm' },
            { key: 'w', label: 'Goes out (New York)', className: 'cell-mdsm' },
            { key: 'o', label: 'Options', className: 'cell-xsm' },
            { key: 'a', label: '', className: 'cell-mdsm' },
          ]}
          empty={<NotInputted what="scheduled announcements" />}
          rows={scheduled.map((q) => [
            <strong key="s">{q.doc.title}</strong>,
            q.doc.audienceLabel,
            <span key="w" style={{ whiteSpace: 'nowrap' }}>
              {formatWhen(q.sendAtMs)}
            </span>,
            [q.doc.push ? 'push' : '', q.doc.email !== 'none' ? 'email' : ''].filter(Boolean).join(', ') || 'in app',
            <form key="a" action={unscheduleAction}>
              <input type="hidden" name="id" value={q.id} />
              <button type="submit" className="whova-btn-main secondary small">
                Move to drafts
              </button>
            </form>,
          ])}
        />
      </Panel>

      <Panel>
        <h2 className="section-header">Drafts</h2>
        <Table
          cols={[
            { key: 's', label: 'Subject', className: 'cell-fill' },
            { key: 't', label: 'Sent to', className: 'cell-mdsm' },
            { key: 'u', label: 'Last edited', className: 'cell-sm' },
            { key: 'a', label: '', className: 'cell-mdsm' },
          ]}
          empty={<NotInputted what="drafts" />}
          rows={drafts.map((q) => [
            <span key="s">
              <strong>{q.doc.title}</strong>
              {q.doc.status === 'failed' ? (
                <>
                  {' '}
                  <Tag color="red" small>
                    not sent
                  </Tag>
                  <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                    {q.doc.error}
                  </span>
                </>
              ) : null}
            </span>,
            q.doc.audienceLabel,
            <span key="u" style={{ whiteSpace: 'nowrap' }}>
              {formatWhen(q.updatedAtMs)}
            </span>,
            <span key="a" style={{ display: 'flex', gap: 8 }}>
              <Link href={`?edit=${q.id}`} className="whova-btn-main secondary small">
                Edit
              </Link>
              <form action={deleteDraftAction}>
                <input type="hidden" name="id" value={q.id} />
                <button type="submit" className="whova-btn-main secondary small">
                  Delete
                </button>
              </form>
            </span>,
          ])}
        />
      </Panel>

      <Panel>
        <h2 className="section-header">Sent</h2>
        <Table
          cols={[
            { key: 's', label: 'Subject', className: 'cell-mdsm', sortKey: 'subject' },
            { key: 'b', label: 'Body', className: 'cell-fill' },
            { key: 't', label: 'Sent to', className: 'cell-mdsm' },
            { key: 'c', label: 'Time sent', className: 'cell-sm', sortKey: 'when' },
            { key: 'p', label: 'Push', className: 'cell-xs' },
          ]}
          sort={sort}
          empty={<NotInputted what="announcements" />}
          rows={pageRows.map((a) => [
            <span key="s">
              <strong>{a.title}</strong>
              {a.status === 'sending' ? (
                <>
                  {' '}
                  <Tag color="orange" small>
                    sending
                  </Tag>
                </>
              ) : null}
            </span>,
            // Capped to the phone's visible table width so a long body wraps there.
            <span key="b" style={{ display: 'block', fontSize: 13, maxWidth: 'calc(100vw - 84px)' }}>
              {a.body}
              {a.note ? (
                <span className="muted" style={{ display: 'block', fontSize: 12, marginTop: 4 }}>
                  {a.note}
                </span>
              ) : null}
            </span>,
            <span key="t">
              {a.to}
              {a.email !== 'no' ? (
                <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                  Email: {a.email}
                </span>
              ) : null}
            </span>,
            <span key="c" style={{ whiteSpace: 'nowrap' }}>
              {formatWhen(a.whenMs) || '—'}
            </span>,
            a.push ? (
              <Tag key="p" color="green" small>
                yes
              </Tag>
            ) : (
              <span className="muted">no</span>
            ),
          ])}
        />
        <Pagination total={sent.length} page={page} perPage={PER_PAGE} baseParams={baseParams} />
      </Panel>
    </>
  );
}
