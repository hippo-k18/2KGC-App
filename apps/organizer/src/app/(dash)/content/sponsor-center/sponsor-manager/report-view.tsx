import Link from 'next/link';
import { BANNER_PLACEMENT_LABEL, percent, roiTotals } from '@kgc/shared';
import type { LinkRow } from '@/lib/campaigns';
import type { ShareLink, SponsorReportRow } from '@/lib/sponsor-report';
import { NotInputted, Panel, StatTiles, Table, Tag } from '../../../ui';
import { RefreshStats, ShareReport } from './report-share';

const NONE = 'none recorded yet';

/** "2027-05-05 14:30 UTC" from an ISO instant. */
const when = (iso: string) => `${iso.slice(0, 16).replace('T', ' ')} UTC`;

/**
 * One sponsor's report.
 *
 * ── Counted, and honest when nothing was ───────────────────────────────────
 *
 * Banner impressions and taps, profile views, document opens, booth visits,
 * leads and tracked link clicks, from `sponsorStats/{id}` (the roll-up in
 * `lib/sponsor-stats.ts`) and the live link and lead counts. Where nothing
 * was recorded the tile says so rather than showing an estimate: "1,240
 * profile views" is a figure somebody quotes in a renewal conversation.
 *
 * ── The link list is there so the match can be checked ─────────────────────
 *
 * A link belongs to a sponsor because somebody typed their name into the owner
 * box on Link Tracking. That is free text and not a key, so the links are named
 * rather than only totalled: an organizer who expected a link and cannot see it
 * here can tell at once that the owner is spelled some other way.
 */
export function SponsorReportView({
  report,
  strays,
  share,
}: {
  report: SponsorReportRow;
  /** Tracked links whose owner matches no sponsor at all. */
  strays: LinkRow[];
  /** The live share link, if one is on. */
  share: ShareLink | null;
}) {
  const t = roiTotals(report.stats);
  const leads = report.stats?.leads;
  return (
    <div style={{ marginTop: 12 }}>
      <h2 style={{ fontSize: 15, marginTop: 0 }}>
        {report.name} <Tag color="blue">{report.tier}</Tag>
      </h2>
      <p className="body-2" style={{ marginTop: 0 }}>
        {report.boothLocation ? `Booth ${report.boothLocation}. ` : ''}
        Everything below is counted. Nothing on this page is estimated.
      </p>

      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
        <span className="muted" style={{ fontSize: 12 }}>
          {report.stats?.rolledUpAt
            ? `Last updated ${when(report.stats.rolledUpAt)}. Added up every 15 minutes.`
            : 'Not added up yet. The numbers are added up every 15 minutes.'}
        </span>
        <RefreshStats key={`RefreshStats:${report.id}`} sponsorId={report.id} />
      </div>

      <StatTiles
        tiles={[
          {
            label: 'Banner impressions',
            value: t.impressions,
            sub: t.impressions ? `${t.dailyViewers} people reached, by day` : NONE,
          },
          {
            label: 'Banner taps',
            value: t.taps,
            sub: t.impressions ? `tap rate ${percent(t.tapRate, t.impressions)}` : NONE,
          },
          {
            label: 'Profile views',
            value: t.profileViews,
            sub: t.profileViews ? `${t.profileViewers} people, by day` : NONE,
          },
          {
            label: 'Document opens',
            value: t.documentOpens,
            sub: t.documentOpens ? 'from their page in the app' : NONE,
          },
        ]}
      />
      <StatTiles
        tiles={[
          {
            label: 'Booth visits',
            value: t.boothVisits,
            sub: t.boothVisits ? 'people who scanned their booth code' : NONE,
          },
          {
            label: 'Leads',
            value: report.leads,
            sub:
              report.leads > 0
                ? leads
                  ? `${leads.hot} hot, ${leads.warm} warm, ${leads.cold} cold`
                  : 'badges scanned at their stand'
                : 'none scanned yet',
          },
          {
            label: 'Link clicks',
            value: report.clicks,
            sub: `across ${report.links.length} ${report.links.length === 1 ? 'link' : 'links'}`,
          },
          {
            label: 'Purchases',
            value: report.orders,
            sub: report.lastClickAt ? `last click ${report.lastClickAt.slice(0, 10)}` : 'bought after following one',
          },
        ]}
      />

      <h3 style={{ fontSize: 14 }}>Banners by placement</h3>
      <Table
        stackSm
        cols={[
          { key: 'p', label: 'Placement', className: 'cell-fill' },
          { key: 'i', label: 'Impressions', className: 'cell-sm' },
          { key: 'v', label: 'People, by day', className: 'cell-sm' },
          { key: 't', label: 'Taps', className: 'cell-sm' },
          { key: 'r', label: 'Tap rate', className: 'cell-sm' },
        ]}
        rows={t.byPlacement.map((p) => [
          BANNER_PLACEMENT_LABEL[p.placement],
          p.impressions,
          p.viewers,
          p.taps,
          percent(p.impressions ? p.taps / p.impressions : 0, p.impressions),
        ])}
        empty={
          <p className="muted" style={{ fontSize: 13 }}>
            No banner impressions recorded yet.{' '}
            <Link href="/content/sponsor-center/advanced-banners">Advanced Banners</Link> is where
            their banners are set up.
          </p>
        }
      />

      <h3 style={{ fontSize: 14 }}>Day by day</h3>
      <Table
        stackSm
        cols={[
          { key: 'd', label: 'Day', className: 'cell-fill' },
          { key: 'i', label: 'Impressions', className: 'cell-sm' },
          { key: 't', label: 'Taps', className: 'cell-sm' },
          { key: 'p', label: 'Profile views', className: 'cell-sm' },
          { key: 'b', label: 'Booth visits', className: 'cell-sm' },
        ]}
        rows={t.byDay.map((d) => [d.day, d.impressions, d.taps, d.profileViews, d.boothVisits])}
        empty={
          <p className="muted" style={{ fontSize: 13 }}>
            Nothing recorded on any day yet.
          </p>
        }
      />

      <h3 style={{ fontSize: 14 }}>Their tracked links</h3>
      <Table
        stackSm
        cols={[
          { key: 'l', label: 'Link', className: 'cell-fill' },
          { key: 'c', label: 'Clicks', className: 'cell-sm' },
          { key: 'o', label: 'Purchases', className: 'cell-sm' },
          { key: 'd', label: 'Last click', className: 'cell-sm' },
        ]}
        rows={report.links.map((l) => [
          <span key="l">
            <strong>{l.label || l.code}</strong>
            <div className="muted" style={{ fontSize: 11 }}>
              /r/{l.code} → {l.destination}
              {l.active ? '' : ' · retired'}
            </div>
          </span>,
          l.clicks,
          l.orders,
          l.lastClickedAt ? l.lastClickedAt.slice(0, 10) : <span className="muted">—</span>,
        ])}
        empty={
          <NotInputted
            what="tracked links for this sponsor"
            compact
            action={
              <Link
                href="/tickets/ticket-marketing/campaign-link-tracking"
                className="whova-btn-main secondary"
              >
                Make one
              </Link>
            }
          />
        }
      />
      <p className="muted" style={{ fontSize: 12 }}>
        A link counts for this sponsor when its owner is their name.
      </p>

      {strays.length > 0 && (
        <Panel style={{ marginTop: 16 }}>
          <h3 style={{ fontSize: 14, marginTop: 0 }}>
            {strays.length} tracked {strays.length === 1 ? 'link belongs' : 'links belong'} to
            somebody who is not a sponsor
          </h3>
          <p className="body-2" style={{ marginTop: 0 }}>
            Usually a speaker referral. If one of these should be on a sponsor report, change its
            owner to the sponsor&rsquo;s name.
          </p>
          <Table
            stackSm
            cols={[
              { key: 'l', label: 'Link', className: 'cell-fill' },
              { key: 'o', label: 'Owner', className: 'cell-md' },
              { key: 'c', label: 'Clicks', className: 'cell-sm' },
            ]}
            rows={strays.map((l) => [l.label || l.code, l.owner, l.clicks])}
          />
        </Panel>
      )}

      <Panel style={{ marginTop: 16 }}>
        <h3 style={{ fontSize: 14, marginTop: 0 }}>Share this report</h3>
        <p className="body-2" style={{ marginTop: 0 }}>
          A link the sponsor can open without signing in. It shows the numbers above, and can be
          saved as a PDF from the browser.
        </p>
        <ShareReport key={`ShareReport:${report.id}`} sponsorId={report.id} link={share ? { url: share.url, createdAt: share.createdAt } : null} />
      </Panel>

      <div className="toolbar">
        {/*
          A plain anchor with `download`. `/export/sponsor-report` answers with a
          CSV and a `Content-Disposition` header, which `next/link` would try to
          treat as a page. The file covers every sponsor, not only this one: the
          question it answers is "how did the sponsorships do", and a file per
          sponsor is eighteen downloads to join by hand.
        */}
        <a href="/export/sponsor-report" className="btn btn-default" download>
          Export every sponsor to CSV
        </a>
      </div>
    </div>
  );
}
