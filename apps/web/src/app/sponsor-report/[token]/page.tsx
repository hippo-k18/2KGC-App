import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SPONSOR_EVENT_CAPS } from '@kgc/shared';
import { loadSponsorReport } from '@/lib/sponsor-report';
import { NONE_YET, reportView, type ReportTile } from '@/lib/sponsor-report-view-core';
import { SITE } from '@/lib/site';
import { SavePdf } from './save-pdf';
import s from './report.module.css';

export const metadata: Metadata = {
  title: 'Sponsor report',
  // A capability link to one sponsor's numbers. Never indexed or cached.
  robots: { index: false, follow: false, nocache: true, noarchive: true },
};

/** Per request: a revoked link must stop working on the next load. */
export const dynamic = 'force-dynamic';

/*
 * The printed page is the report only. The site header, footer, consent
 * notice and anything else beside `<main>` are hidden in print, and only
 * on a page that holds a report.
 */
const PRINT_ONLY_REPORT = `
@media print {
  @page { margin: 0.6in; }
  body:has([data-sponsor-report]) > *:not(main) { display: none !important; }
  body:has([data-sponsor-report]) { background: var(--white) !important; }
}
`;

function Tiles({ tiles }: { tiles: ReportTile[] }) {
  return (
    <div className={s.tiles}>
      {tiles.map((t) => (
        <div key={t.label} className={s.tile}>
          <p className={s.tileLabel}>{t.label}</p>
          <p className={`${s.tileValue}${t.value === NONE_YET || /^No /.test(t.value) ? ` ${s.none}` : ''}`}>{t.value}</p>
          {t.sub ? <p className={s.tileSub}>{t.sub}</p> : null}
        </div>
      ))}
    </div>
  );
}

/**
 * `/sponsor-report/{token}`: one sponsor's results, shared by a link the
 * team makes on the dashboard's Sponsor Manager (T566, B4). The numbers are
 * the dashboard's roll-up in `sponsorStats`; nothing on this page is estimated.
 */
export default async function SponsorReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ print?: string }>;
}) {
  const { token } = await params;
  const data = await loadSponsorReport(decodeURIComponent(token));
  if (!data) notFound();
  const { sponsor, stats } = data;
  const v = reportView(stats);
  const autoPrint = (await searchParams).print === '1';
  const meta = [sponsor.tier && `${sponsor.tier} sponsor`, sponsor.booth && `Booth ${sponsor.booth}`].filter(Boolean).join(' · ');

  return (
    <section className={s.page} data-sponsor-report="">
      <style>{PRINT_ONLY_REPORT}</style>
      <div className="wrap">
        <p className="eyebrow">Sponsor report</p>
        <div className={s.head}>
          <div className={s.who}>
            {sponsor.logoURL ? (
              // A stored upload on Firebase Storage; next/image has no remote hosts configured.
              // eslint-disable-next-line @next/next/no-img-element
              <img className={s.logo} src={sponsor.logoURL} alt="" />
            ) : null}
            <div>
              <h1 className={s.title}>{sponsor.name}</h1>
              {meta ? <p className={s.meta}>{meta}</p> : null}
              <p className={s.meta}>{v.updated ? `Updated ${v.updated}` : 'Not counted yet'}</p>
            </div>
          </div>
          <SavePdf autoPrint={autoPrint} className={`btn btn-primary btn-sm ${s.noPrint}`} />
        </div>

        {!v.hasStats ? (
          <p className="notice">
            Nothing has been counted for {sponsor.name} yet. Numbers appear here once attendees start seeing
            banners, opening the sponsor page and visiting the booth.
          </p>
        ) : null}

        <Tiles tiles={v.tiles} />

        <div className={s.section}>
          <h2>Banners by placement</h2>
          {v.placements.length === 0 ? (
            <p className={s.empty}>{NONE_YET}.</p>
          ) : (
            <table className={s.table}>
              <thead>
                <tr>
                  <th>Placement</th>
                  <th>Impressions</th>
                  <th>Taps</th>
                  <th>Tap rate</th>
                  <th>People, summed by day</th>
                </tr>
              </thead>
              <tbody>
                {v.placements.map((p) => (
                  <tr key={p.label}>
                    <td>{p.label}</td>
                    <td>{p.impressions}</td>
                    <td>{p.taps}</td>
                    <td>{p.tapRate}</td>
                    <td>{p.viewers}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className={s.section}>
          <h2>By day</h2>
          {v.days.length === 0 ? (
            <p className={s.empty}>{NONE_YET}.</p>
          ) : (
            <table className={s.table}>
              <thead>
                <tr>
                  <th>Day</th>
                  <th>Impressions</th>
                  <th>Taps</th>
                  <th>Profile views</th>
                  <th>Booth visits</th>
                </tr>
              </thead>
              <tbody>
                {v.days.map((d) => (
                  <tr key={d.label}>
                    <td>{d.label}</td>
                    <td>{d.impressions}</td>
                    <td>{d.taps}</td>
                    <td>{d.profileViews}</td>
                    <td>{d.boothVisits}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className={s.section}>
          <h2>Documents and links</h2>
          <Tiles tiles={v.other} />
        </div>

        <div className={s.note}>
          <p>
            <strong>How these are counted.</strong> An impression is counted when a banner is on screen in the
            KGC app, at most {SPONSOR_EVENT_CAPS.impression} times per person per day, or when it is shown on the website after someone
            registers. A tap is a tap on the banner. Booth visits are different attendees who scanned the
            booth&rsquo;s code in the app. Leads are the badges your staff scanned. Nothing here is estimated.
          </p>
          <p>
            Questions: <a href={`mailto:${SITE.partnerEmail}`}>{SITE.partnerEmail}</a>
          </p>
        </div>
      </div>
    </section>
  );
}
