import Link from 'next/link';
import { formatBoothCode } from '@kgc/shared';
import { requireOrganizer } from '@/lib/auth';
import { exportFilename } from '@/lib/csv';
import { eventTimeZone } from '@/lib/event';
import { loadContest } from '@/lib/passport-contest';
import { completionCsv, scanTime } from '@/lib/passport-contest-core';
import { ConfirmButton } from '../../../form';
import { PageHeader, Panel, StatTiles, Table, Tag } from '../../../ui';
import { newBoothCodeAction } from './actions';
import { CsvDownload, DrawForm, MakeCodesForm } from './contest-forms';

export const dynamic = 'force-dynamic';

const PRINT = '/content/exhibitor-center/passport-contest/print';

/**
 * Content › Exhibitor Center › Passport Contest (T566, B5).
 *
 * Attendees collect a stamp at each booth by scanning the booth's printed
 * code in the app; a full passport enters the prize draw. The website writes
 * the stamps (`passportStamps`); this screen makes the codes, shows who has
 * finished, and runs the draw.
 *
 * Stamps a phone kept before scanning existed are carried over as "device"
 * stamps. They are shown, and never count: not for finishing, not for the
 * draw, not as a booth visit.
 */
export default async function PassportContestPage() {
  await requireOrganizer();
  const [view, tz] = await Promise.all([loadContest(), eventTimeZone()]);
  const { booths, totals, completion, draws } = view;
  const missing = booths.filter((b) => !b.code).length;

  return (
    <>
      <PageHeader
        title="Passport Contest"
        info={
          <>
            <strong>How a stamp is earned</strong>
            <p>
              Each booth shows its printed code. An attendee scans it in the KGC app (Me or People, then
              Scan) and gets that booth&rsquo;s stamp. Someone who has scanned every booth has finished and
              is in the draw.
            </p>
            <p>
              Stamps carried over from a phone from before booth codes existed are listed, but never count
              toward finishing or the draw.
            </p>
          </>
        }
        actions={
          <Link className="whova-btn-main primary" href={PRINT} aria-disabled={booths.length === 0}>
            Print booth codes
          </Link>
        }
        links={[
          <Link key="e" href="/content/exhibitor-center/exhibitor-manager">
            Exhibitor Manager
          </Link>,
        ]}
      />

      <StatTiles
        tiles={[
          { label: 'Booths in the contest', value: totals.booths, sub: `${totals.boothsWithCode} with a code` },
          { label: 'Attendees with a stamp', value: totals.entrants },
          {
            label: 'Finished',
            value: totals.finishers,
            sub: totals.booths > 0 ? `scanned all ${totals.booths}` : 'no booths yet',
          },
          { label: 'Scanned stamps', value: totals.scanned },
          { label: 'Carried over', value: totals.carried, sub: 'from phones, not counted' },
        ]}
      />

      <Panel>
        <h2 className="section-header">Booths</h2>
        <div className="toolbar" style={{ marginBottom: 12 }}>
          <MakeCodesForm missing={missing} />
        </div>
        <Table
          cols={[
            { key: 'booth', label: 'Booth', className: 'cell-sm' },
            { key: 'name', label: 'Company' },
            { key: 'code', label: 'Code', className: 'cell-sm' },
            { key: 'visitors', label: 'Visitors', className: 'cell-sm' },
            { key: 'act', label: '', className: 'cell-sm' },
          ]}
          rowKeys={booths.map((b) => b.id)}
          rows={booths.map((b) => [
            b.booth || '–',
            <>
              {b.name} {b.kind === 'exhibitor' ? <Tag>Exhibitor only</Tag> : null}
            </>,
            b.code ? <code key="c">{formatBoothCode(b.code)}</code> : <span style={{ color: 'var(--muted)' }}>No code</span>,
            b.visitors,
            <ConfirmButton
              key="n"
              action={newBoothCodeAction}
              label={b.code ? 'New code' : 'Make code'}
              variant={b.code ? 'danger' : 'primary'}
              hidden={{ boothId: b.id }}
            >
              {b.code
                ? `The printed card for ${b.name} stops working at once. Print and put out the new one. Stamps already collected stay.`
                : `Makes a code for ${b.name}.`}
            </ConfirmButton>,
          ])}
          empty="No exhibitors yet. Booths come from Sponsor Manager and Exhibitor Manager: every sponsor or exhibitor marked as exhibiting is in the contest."
        />
      </Panel>

      <Panel>
        <h2 className="section-header" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          Completion
          <CsvDownload
            csv={completionCsv(completion, tz)}
            filename={exportFilename('passport-contest', new Date())}
            disabled={completion.length === 0}
          />
        </h2>
        <Table
          cols={[
            { key: 'name', label: 'Attendee' },
            { key: 'stamped', label: 'Scanned', className: 'cell-sm' },
            { key: 'finished', label: 'Finished', className: 'cell-sm' },
            { key: 'carried', label: 'Carried over from phone', className: 'cell-sm' },
            { key: 'last', label: 'Last scan', className: 'cell-sm' },
          ]}
          rows={completion.map((r) => [
            <>
              {r.name || <span style={{ color: 'var(--muted)' }}>Name not on file</span>}
              {r.email ? <div style={{ color: 'var(--muted)', fontSize: 12 }}>{r.email}</div> : null}
            </>,
            `${r.stamped} of ${r.of}`,
            r.finished ? <Tag color="green">Finished</Tag> : 'No',
            r.carried > 0 ? r.carried : '–',
            scanTime(r.lastAt, tz),
          ])}
          empty="No stamps yet. They appear here when attendees scan booth codes in the app."
        />
      </Panel>

      <Panel>
        <h2 className="section-header">Prize draw</h2>
        <p className="body-2">
          Draws at random among the {totals.finishers} {totals.finishers === 1 ? 'person who has' : 'people who have'}{' '}
          finished. Carried-over stamps do not count. Each draw is saved below.
        </p>
        <DrawForm finishers={totals.finishers} />
        {draws.length > 0 ? (
          <div style={{ marginTop: 16 }}>
            <Table
              cols={[
                { key: 'at', label: 'When', className: 'cell-md' },
                { key: 'w', label: 'Winners' },
                { key: 'f', label: 'From', className: 'cell-sm' },
                { key: 'by', label: 'Drawn by', className: 'cell-md' },
              ]}
              rows={draws.map((d) => [
                scanTime(d.at, tz),
                <ol key="w" style={{ margin: 0, paddingLeft: 18 }}>
                  {d.winners.map((w, i) => (
                    <li key={i}>
                      {w.name}
                      {w.email ? <span style={{ color: 'var(--muted)' }}> · {w.email}</span> : null}
                    </li>
                  ))}
                </ol>,
                `${d.finishers} finished`,
                d.by,
              ])}
            />
          </div>
        ) : null}
      </Panel>
    </>
  );
}
