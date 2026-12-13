import Link from 'next/link';
import {
  BANNER_PLACEMENT_LABEL,
  bannerWeight,
  eventDay,
  percent,
  roiTotals,
  tierName,
} from '@kgc/shared';
import { requireOrganizer } from '@/lib/auth';
import { listSponsors } from '@/lib/data';
import { eventTimeZone, sponsorTiers } from '@/lib/event';
import { recordError } from '@/lib/errors';
import { listBanners } from '@/lib/sponsor-banners';
import { bannerStatus, placementShares, type BannerStatus } from '@/lib/sponsor-banners-core';
import { allSponsorStats } from '@/lib/sponsor-stats';
import { ConfirmButton } from '../../../form';
import { Banner, GapPanel, NotInputted, PageHeader, Panel, ROW_ACTION, StatTiles, Table, Tag } from '../../../ui';
import { deleteBannerAction, toggleBannerAction } from './actions';
import { BannerForm } from './banner-form';

export const dynamic = 'force-dynamic';

/**
 * Content › Sponsor Center › Advanced Banners (T566, B4).
 *
 * Whova's rotating sponsor banner: artwork per sponsor, the places it shows,
 * how often it comes round, and its dates. Stored in `sponsorBanners`; the app
 * rotates them (smooth weighted round robin, `rotationCycle` in
 * `@kgc/shared`), the website shows the `registration` placement on its order
 * page, and both count impressions and taps into `sponsorEvents`, which the
 * roll-up turns into the numbers in this list.
 *
 * Weight left blank follows the sponsor's tier, as the old computed-only
 * version of this screen did, so upgrading a sponsor still moves their
 * banners without anybody editing them.
 */

const ROUTE = '/content/sponsor-center/advanced-banners';

const STATUS_COLOR: Record<BannerStatus, 'green' | 'blue' | 'grey' | 'orange'> = {
  Live: 'green',
  Scheduled: 'blue',
  Paused: 'orange',
  Ended: 'grey',
};

const DONE: Record<string, string> = {
  paused: 'Banner paused.',
  resumed: 'Banner resumed.',
  deleted: 'Banner deleted.',
};

export default async function AdvancedBannersPage({
  searchParams,
}: {
  searchParams: Promise<{ new?: string; edit?: string; error?: string; done?: string }>;
}) {
  await requireOrganizer();
  const sp = await searchParams;

  const [sponsors, tiers, banners, stats, timeZone] = await Promise.all([
    listSponsors({ includeArchived: true }),
    sponsorTiers(),
    listBanners(),
    allSponsorStats().catch((err) => {
      recordError('advancedBanners.stats', err);
      return new Map();
    }),
    eventTimeZone(),
  ]);

  const today = eventDay(new Date(), timeZone);
  const byId = new Map(sponsors.map((s) => [s.id, s]));
  const tierOf = (id: string) => byId.get(id)?.tier;
  const weightOf = (b: { weight?: number; sponsorId: string }) => bannerWeight(b, tierOf, tiers);
  const tierWeight = (id: string) => bannerWeight({ sponsorId: id }, tierOf, tiers);
  const listed = new Set(sponsors.filter((s) => !s.hidden && !s.archived).map((s) => s.id));
  const shares = placementShares(banners, weightOf, today, listed);

  /** Impressions and taps per banner, summed from every sponsor's roll-up. */
  const counts = new Map<string, { impressions: number; taps: number }>();
  for (const s of stats.values()) {
    for (const [id, c] of Object.entries(roiTotals(s).banners)) counts.set(id, c);
  }
  const rolledUpAt = [...stats.values()].map((s) => s.rolledUpAt).filter(Boolean).sort().at(-1);

  const statuses = banners.map((b) => bannerStatus(b, today));
  const live = statuses.filter((s) => s === 'Live').length;
  const totalImpressions = [...counts.values()].reduce((n, c) => n + c.impressions, 0);
  const totalTaps = [...counts.values()].reduce((n, c) => n + c.taps, 0);

  const editing = sp.edit ? banners.find((b) => b.id === sp.edit) : undefined;
  const showForm = sp.new === '1' || Boolean(editing);
  const choosable = sponsors
    .filter((s) => !s.archived || s.id === editing?.sponsorId)
    .map((s) => ({ id: s.id, name: s.name, tierWeight: tierWeight(s.id) }));

  return (
    <>
      <PageHeader
        title="Advanced Banners"
        info={
          <>
            <strong>Rotating sponsor banners</strong>
            <p>
              Each placement rotates its live banners. A banner with weight 3 comes round three
              times as often as one with weight 1. Blank weight follows the sponsor&rsquo;s tier
              on Sponsor Tiering.
            </p>
            <p>
              Impressions and taps come from the app and the website, added up every 15 minutes.
            </p>
          </>
        }
        tags={
          <Tag color={live > 0 ? 'green' : 'grey'} fill="outline">
            {live} live
          </Tag>
        }
        actions={
          showForm ? null : (
            <Link className="whova-btn-main primary" href="?new=1">
              Add banner
            </Link>
          )
        }
        links={[
          <Link key="m" href="/content/sponsor-center/sponsor-manager">
            Sponsor Manager
          </Link>,
          <Link key="t" href="/content/sponsor-center/sponsor-tiering">
            Sponsor Tiering
          </Link>,
        ]}
      />

      {sp.error ? <Banner kind="danger">{sp.error}</Banner> : null}
      {sp.done && DONE[sp.done] ? <Banner kind="success">{DONE[sp.done]}</Banner> : null}

      {showForm ? (
        <Panel>
          <h2 style={{ fontSize: 15, marginTop: 0 }}>{editing ? 'Edit banner' : 'Add a banner'}</h2>
          {sponsors.length === 0 ? (
            <NotInputted
              what="sponsors"
              action={
                <Link className="whova-btn-main primary" href="/content/sponsor-center/sponsor-manager?new=1">
                  Add a sponsor first
                </Link>
              }
            />
          ) : (
            <BannerForm key={editing?.id ?? 'new'} existing={editing} sponsors={choosable} />
          )}
          <p style={{ marginBottom: 0 }}>
            <Link href={ROUTE}>Back to the list</Link>
          </p>
        </Panel>
      ) : null}

      <StatTiles
        tiles={[
          { label: 'Banners', value: banners.length, sub: `${live} live today` },
          { label: 'Impressions', value: totalImpressions, sub: totalImpressions ? 'all banners' : 'none recorded yet' },
          { label: 'Taps', value: totalTaps, sub: totalTaps ? 'all banners' : 'none recorded yet' },
          { label: 'Tap rate', value: percent(totalImpressions ? totalTaps / totalImpressions : 0, totalImpressions), sub: rolledUpAt ? `updated ${rolledUpAt.slice(0, 16).replace('T', ' ')} UTC` : 'not added up yet' },
        ]}
      />

      <Panel style={{ marginTop: 16 }}>
        <Table
          cols={[
            { key: 'a', label: 'Banner', className: 'cell-md' },
            { key: 's', label: 'Sponsor', className: 'cell-sm' },
            { key: 'p', label: 'Placements (share of rotation)', className: 'cell-fill' },
            { key: 'w', label: 'Weight', className: 'cell-xs' },
            { key: 'd', label: 'Dates', className: 'cell-sm' },
            { key: 'st', label: 'Status', className: 'cell-xs' },
            { key: 'i', label: 'Impressions', className: 'cell-xs' },
            { key: 't', label: 'Taps', className: 'cell-xs' },
            { key: 'r', label: 'Tap rate', className: 'cell-xs' },
            { key: 'x', label: '', className: 'cell-sm' },
          ]}
          rows={banners.map((b, i) => {
            const sponsor = byId.get(b.sponsorId);
            const c = counts.get(b.id) ?? { impressions: 0, taps: 0 };
            const status = statuses[i];
            return [
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key="a"
                src={b.imageURL}
                alt={b.alt ?? sponsor?.name ?? ''}
                style={{ width: 200, aspectRatio: '4 / 1', objectFit: 'cover', borderRadius: 2, border: '1px solid var(--hairline)' }}
              />,
              <div key="s">
                <div>{sponsor?.name ?? b.sponsorId}</div>
                {sponsor ? (
                  <Tag small color={sponsor.tier === tiers[0]?.id ? 'purple' : 'blue'}>
                    {tierName(tiers, sponsor.tier)}
                  </Tag>
                ) : null}
                {sponsor && !listed.has(sponsor.id) ? (
                  <div className="muted" style={{ fontSize: 11 }}>
                    sponsor hidden, not shown
                  </div>
                ) : null}
              </div>,
              <ul key="p" style={{ margin: 0, paddingLeft: 16, fontSize: 12 }}>
                {b.placements.map((p) => {
                  const share = shares.get(p)?.get(b.id);
                  return (
                    <li key={p}>
                      {BANNER_PLACEMENT_LABEL[p]}
                      {share != null ? <span className="muted"> · {Math.round(share * 100)}%</span> : null}
                    </li>
                  );
                })}
              </ul>,
              b.weight != null ? String(b.weight) : <span key="w" className="muted">by tier ({weightOf(b)})</span>,
              <span key="d" style={{ fontSize: 12 }}>
                {b.startsOn || b.endsOn ? `${b.startsOn ?? 'now'} to ${b.endsOn ?? 'no end'}` : <span className="muted">always</span>}
              </span>,
              <Tag key="st" small color={STATUS_COLOR[status]}>
                {status}
              </Tag>,
              c.impressions,
              c.taps,
              percent(c.impressions ? c.taps / c.impressions : 0, c.impressions),
              <span key="x" style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 4 }}>
                <Link href={`?edit=${b.id}`} style={ROW_ACTION}>
                  Edit
                </Link>
                <form action={toggleBannerAction} style={{ display: 'inline' }}>
                  <input type="hidden" name="id" value={b.id} />
                  <input type="hidden" name="active" value={b.active ? '' : '1'} />
                  <button type="submit" className="linkish" style={{ ...ROW_ACTION, background: 'none', border: 0 }}>
                    {b.active ? 'Pause' : 'Resume'}
                  </button>
                </form>
                <ConfirmButton action={deleteBannerAction} label="Delete" hidden={{ id: b.id }} width={260}>
                  Delete this banner and its artwork? Its counts stay in the sponsor&rsquo;s report.
                  Pause it instead to keep it for later.
                </ConfirmButton>
              </span>,
            ];
          })}
          empty={
            <NotInputted
              what="banners"
              action={
                <Link className="whova-btn-main primary" href="?new=1">
                  Add the first one
                </Link>
              }
            />
          }
        />
      </Panel>

      <GapPanel style={{ marginTop: 16 }}>
        <h2 style={{ fontSize: 15, marginTop: 0 }}>Not built here</h2>
        <ul className="muted" style={{ fontSize: 13, lineHeight: 1.7, marginBottom: 0 }}>
          <li>
            <strong>The leaderboard screen itself arrives with T555.</strong> The Leaderboard
            sponsorship placement is stored and sold one sponsor at a time now, and the app has
            the banner component ready for it; until the leaderboard ships there is nowhere for
            it to appear.
          </li>
          <li>
            <strong>No sponsored-session placement.</strong> The upper tiers include one, and it is
            a session on the agenda rather than a banner. Link a session to a sponsor under
            Sponsored sessions in{' '}
            <Link href="/content/sponsor-center/sponsor-manager">Sponsor Manager</Link>.
          </li>
        </ul>
      </GapPanel>
    </>
  );
}
