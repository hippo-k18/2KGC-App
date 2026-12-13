import Link from 'next/link';
import { requireOrganizer } from '@/lib/auth';
import { directoryUids } from '@/lib/cohorts';
import { listAttendees } from '@/lib/data';
import { segmentFamilies } from '@/lib/segments-core';
import { ROUTES } from '@/lib/nav';
import { Email, GapPanel, PER_PAGE, PageHeader, Pagination, Panel, SearchInput, Table, Tag, listParams, paginate, sortRows } from '../../ui';

export const dynamic = 'force-dynamic';

/**
 * Attendees › Segments.
 *
 * Whova's segments are the sharpest idea in the product: an answer to a
 * registration question becomes a named cohort with no configuration, and that
 * cohort is then a target for announcements, a field on the badge and a column
 * in the check-in count. "Everyone who ticked dietary: vegan" exists as an
 * object the moment the first person ticks it.
 *
 * **We have no registration answers.** Question Forms is unbuilt, there is no
 * answers store, and `gaps.ts` records segments as blocked behind it rather
 * than behind anything of their own. So none of what follows is that.
 *
 * What follows is the cohorts this data model can honestly produce: which tier
 * someone bought, whether they have opened the app, whether their profile
 * actually reached the directory, and how many colleagues came with them. Four
 * families, all **derived at read time from fields that exist for another
 * purpose**. None of them is authored, named, saved or targetable, and the
 * screen says so in every place it could be mistaken for otherwise.
 *
 * ── Every query behind this is one equality filter ──────────────────────────
 *
 * `listAttendees()` and `directoryUids()` each do a single
 * `where('eventId', '==', EVENT_ID)` and sort in memory. That filter is served
 * by Firestore's automatic single-field index; adding an `orderBy` would make
 * it a composite-index query this repo does not declare, and the emulator does
 * not enforce indexes, so it would pass locally and fail in production with
 * `failed-precondition`. Fifty attendees group in microseconds.
 */

export default async function SegmentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireOrganizer();

  const sp = await searchParams;
  const q = typeof sp.q === 'string' ? sp.q : undefined;
  const seg = typeof sp.seg === 'string' ? sp.seg : undefined;
  const { page, sort, baseParams } = listParams(sp);

  const [all, listed] = await Promise.all([listAttendees(), directoryUids()]);

  const families = segmentFamilies(all, listed);

  const selected = families.flatMap((f) => f.segments).find((s) => s.key === seg);

  const needle = (q ?? '').trim().toLowerCase();
  const source = selected ? selected.members : all;
  const matched = source.filter((a) => {
    if (!needle) return true;
    return [a.name, a.email, a.title, a.company, a.ticketType]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(needle));
  });
  const rows = sortRows(matched, sort.by, sort.dir, {
    name: (a) => a.name,
    company: (a) => a.company ?? '',
    ticket: (a) => a.ticketType ?? '',
    signedin: (a) => (a.signedIn ? 1 : 0),
  });
  const pageRows = paginate(rows, page, PER_PAGE);

  const pct = (n: number) => (all.length === 0 ? '0%' : `${Math.round((n / all.length) * 100)}%`);
  const href = (next: { q?: string; seg?: string }) => {
    const p = new URLSearchParams();
    if (next.q) p.set('q', next.q);
    if (next.seg) p.set('seg', next.seg);
    const s = p.toString();
    return s ? `?${s}` : '/attendees/segments';
  };

  return (
    <>
      <PageHeader
        title="Segments"
        info={
          <>
            <strong>Built-in segments</strong>
            <p>These groups are worked out from your attendee list. Custom segments are not available yet.</p>
            <p>You can send an announcement to any of them from Engagement › Announcements.</p>
          </>
        }
        links={[
          <Link key="a" href={ROUTES.attendees}>
            Attendees
          </Link>,
          <Link key="c" href="/attendees/categories">
            Categories
          </Link>,
          <Link key="t" href={ROUTES.createTickets}>
            Ticket Setup
          </Link>,
        ]}
      />

      <Panel>
        <p className="body-2">
          {all.length} attendees, grouped four ways. Each person appears once in every group.
        </p>
      </Panel>

      {families.map((f) => (
        <Panel key={f.id}>
          <h2 className="section-header">{f.title}</h2>
          <p className="muted" style={{ fontSize: 12, marginTop: -6 }}>
            {f.caveat}
          </p>
          <Table
            cols={[
              { key: 's', label: 'Segment', className: 'cell-mdsm' },
              // `cell-xs` is 68px and "Attendees" needs 86, so the header ran
              // straight into the one beside it and the two read as one word.
              { key: 'n', label: 'Attendees', className: 'cell-xsm' },
              { key: 'p', label: 'Share', className: 'cell-xs' },
              { key: 'w', label: 'What it means', className: 'cell-fill' },
              { key: 'v', label: '', className: 'cell-xs cell-end-align' },
            ]}
            empty="No attendees yet"
            rows={f.segments.map((s) => [
              <span key="s">
                <strong>{s.label}</strong>
                {s.key === 'dir:pending' && s.members.length > 0 && (
                  <div>
                    <Tag color="orange" small>
                      not listed yet
                    </Tag>
                  </div>
                )}
              </span>,
              <strong key="n">{s.members.length}</strong>,
              <span key="p" className="muted">
                {pct(s.members.length)}
              </span>,
              <span key="w" style={{ fontSize: 13 }}>
                {s.note}
              </span>,
              s.members.length > 0 ? (
                <Link key="v" className="btn btn-default btn-sm" href={href({ q, seg: s.key })}>
                  View
                </Link>
              ) : (
                <span key="v" className="muted">
                  —
                </span>
              ),
            ])}
          />
        </Panel>
      ))}

      <Panel>
        <h2 className="section-header">
          {selected ? `Who is in “${selected.label}”` : 'Everyone in the attendee list'}
        </h2>
        {selected ? (
          <p className="muted" style={{ fontSize: 12, marginTop: -6 }}>
            {selected.note}
          </p>
        ) : null}

        <form method="get" className="toolbar">
          {seg ? <input type="hidden" name="seg" value={seg} /> : null}
          <SearchInput defaultValue={q} width={420} placeholder="Name, email or company" />
          <button type="submit" className="btn btn-default">
            Search
          </button>
          {q || seg ? (
            <Link className="btn btn-default" href="/attendees/segments">
              Clear
            </Link>
          ) : null}
        </form>

        <Table
          cols={[
            { key: 'n', label: 'Name', className: 'cell-mdsm', sortKey: 'name' },
            { key: 'co', label: 'Company', className: 'cell-mdsm cell-truncate', sortKey: 'company' },
            { key: 't', label: 'Ticket', className: 'cell-sm', sortKey: 'ticket' },
            { key: 'app', label: 'App', className: 'cell-xs', sortKey: 'signedin' },
            { key: 'd', label: 'Directory', className: 'cell-sm' },
          ]}
          sort={sort}
          empty="Nobody matches that"
          rows={pageRows.map((a) => [
            <span key="n">
              <strong>{a.name}</strong>
              <div className="muted" style={{ fontSize: 12 }}>
                <Email address={a.email} />
              </div>
            </span>,
            a.company ?? <span className="muted">—</span>,
            a.ticketType ?? <span className="muted">no ticket</span>,
            a.signedIn ? (
              <Tag key="app" color="green" fill="outline" small>
                yes
              </Tag>
            ) : (
              <Tag key="app" color="grey" fill="outline" small>
                not yet
              </Tag>
            ),
            !a.signedIn ? (
              <span key="d" className="muted">
                not signed in
              </span>
            ) : !a.visibleInDirectory ? (
              <Tag key="d" color="red" small>
                opted out
              </Tag>
            ) : a.uid && listed.has(a.uid) ? (
              'listed'
            ) : (
              <Tag key="d" color="orange" small>
                not listed yet
              </Tag>
            ),
          ])}
        />
        <Pagination total={rows.length} page={page} perPage={PER_PAGE} baseParams={baseParams} />
      </Panel>

      <GapPanel>
        <h2 className="section-header">Not built here</h2>
        <ul className="body-2" style={{ paddingLeft: 18 }}>
          <li>
            <strong>Segments from registration answers.</strong> The actual feature. Needs Question
            Forms first — a form builder, an answers store, and the derivation on top of it. Roughly
            6–9 days for the forms and 3–4 for the segments, and note Whova&apos;s rule that a form
            locks after the first response, which exists because a question edited mid-sale silently
            re-labels everyone who already answered.
          </li>
          <li>
            <strong>Saving a segment.</strong> There is no segment object in <code>models.ts</code>{' '}
            and nothing writes one. Every group above is a filter evaluated on this request and
            thrown away when the page finishes rendering.
          </li>
          <li>
            <strong>Segments on the badge or at the door.</strong> Whova prints a segment on the
            badge and counts by it at check-in. <code>badgeTemplates</code> and{' '}
            <code>badgePrintJobs</code> are modelled and nothing writes them, and the check-in lists
            are fixed rather than derived.
          </li>
          <li>
            <strong>Add-on purchases as a segment.</strong> Whova segments by what someone bought on
            top of a ticket. <code>OrderDoc.items</code> carries the lines, but there are no add-on
            products in <code>ticketTypes</code> to buy — a tier includes workshops or it does not.
          </li>
        </ul>
      </GapPanel>
    </>
  );
}
