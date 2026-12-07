import type { BadgeSize } from '@kgc/shared';

/**
 * One printed name badge (T535): the kiosk prints it on check-in, the desk
 * reprints it, and Name Badges previews it. One component so the three cannot
 * drift into three different badges.
 *
 * No hooks, so a server page and a client kiosk both render it. It takes the
 * QR as a path (see `BadgeData` in `lib/badges.ts`), never as the secret.
 *
 * ── Printing ───────────────────────────────────────────────────────────────
 *
 * `badgePrintCss` sets `@page` to the badge's own size with no margin, so the
 * browser prints one badge on one label, with no header or footer, and hides
 * everything on the page except `.badge-print`. With Chrome started with
 * `--kiosk-printing` the dialog is skipped and it goes straight to the default
 * printer. `print-color-adjust: exact` prints the colour band without the
 * "Background graphics" box, which a silent print cannot tick.
 */

export interface BadgeCardData {
  name: string;
  title?: string;
  company?: string;
  band: { label: string; band: string; text: string } | null;
  qr: { d: string; size: number };
}

export interface BadgeCardLayout {
  size: BadgeSize;
  showTitle: boolean;
  showCompany: boolean;
  showLogo: boolean;
}

const QUIET = 4;

export function BadgeCard({ badge, layout }: { badge: BadgeCardData; layout: BadgeCardLayout }) {
  const span = badge.qr.size + QUIET * 2;
  return (
    <div className={`kbadge kbadge-${layout.size}`}>
      <div className="kbadge-body">
        <div className="kbadge-fields">
          {layout.showLogo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="kbadge-logo" src="/kgc/logo-colour.png" alt="KGC" />
          ) : null}
          <div className="kbadge-name">{badge.name}</div>
          {layout.showTitle && badge.title ? <div className="kbadge-title">{badge.title}</div> : null}
          {layout.showCompany && badge.company ? <div className="kbadge-company">{badge.company}</div> : null}
        </div>
        <svg
          className="kbadge-qr"
          viewBox={`0 0 ${span} ${span}`}
          role="img"
          aria-label="Session check-in code"
          shapeRendering="crispEdges"
        >
          <rect width={span} height={span} fill="#fff" />
          <path d={badge.qr.d} fill="#000" transform={`translate(${QUIET} ${QUIET})`} />
        </svg>
      </div>
      {badge.band ? (
        <div className="kbadge-band" style={{ background: badge.band.band, color: badge.band.text }}>
          {badge.band.label}
        </div>
      ) : null}
    </div>
  );
}

/** The badge's own look, on screen and on paper. */
export const BADGE_CSS = `
.kbadge {
  background: #fff;
  box-sizing: border-box;
  color: #111;
  display: flex;
  flex-direction: column;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
  overflow: hidden;
}
.kbadge-4x3 { width: 4in; height: 3in; }
.kbadge-a6 { width: 105mm; height: 148mm; }
.kbadge-body { display: flex; flex: 1 1 auto; min-height: 0; padding: 0.2in 0.22in 0.12in; }
.kbadge-fields { display: flex; flex: 1 1 auto; flex-direction: column; min-width: 0; }
.kbadge-logo { height: 0.34in; margin-bottom: 0.14in; object-fit: contain; object-position: left; width: auto; align-self: flex-start; }
.kbadge-name { font-size: 30px; font-weight: 700; line-height: 1.08; overflow-wrap: anywhere; }
.kbadge-title { font-size: 14px; margin-top: 6px; overflow-wrap: anywhere; }
.kbadge-company { font-size: 16px; font-weight: 600; margin-top: 4px; overflow-wrap: anywhere; }
.kbadge-qr { align-self: flex-end; flex: 0 0 1.15in; height: 1.15in; margin-left: 0.14in; width: 1.15in; }
.kbadge-band {
  flex: 0 0 0.42in;
  font-size: 15px;
  font-weight: 700;
  letter-spacing: 1.5px;
  line-height: 0.42in;
  overflow: hidden;
  print-color-adjust: exact;
  -webkit-print-color-adjust: exact;
  text-align: center;
  text-overflow: ellipsis;
  text-transform: uppercase;
  white-space: nowrap;
}
/* A6 is portrait: everything stacks, the name grows and the QR sits centred. */
.kbadge-a6 .kbadge-body { align-items: center; flex-direction: column; padding: 8mm 8mm 5mm; text-align: center; }
.kbadge-a6 .kbadge-fields { align-items: center; flex: 0 0 auto; width: 100%; }
.kbadge-a6 .kbadge-logo { align-self: center; height: 12mm; margin-bottom: 7mm; object-position: center; }
.kbadge-a6 .kbadge-name { font-size: 40px; }
.kbadge-a6 .kbadge-title { font-size: 17px; margin-top: 3mm; }
.kbadge-a6 .kbadge-company { font-size: 20px; margin-top: 2mm; }
.kbadge-a6 .kbadge-qr { align-self: center; flex: 0 0 38mm; height: 38mm; margin: auto 0 0; width: 38mm; }
.kbadge-a6 .kbadge-band { flex-basis: 14mm; font-size: 18px; line-height: 14mm; }
`;

/**
 * Print only `.badge-print`, on a page exactly the badge's size. Rendered once
 * on a page, for the one size that page prints.
 *
 * `.badge-print` must be a direct child of `<body>` (the kiosk portals it
 * there). Everything else at that level is `display: none` rather than
 * hidden, because hidden content still takes up space, and on a label printer
 * space is a second, blank label.
 */
export function badgePrintCss(size: BadgeSize): string {
  const page = size === 'a6' ? '105mm 148mm' : '4in 3in';
  return `
.badge-print { display: none; }
@media print {
  @page { size: ${page}; margin: 0; }
  html, body { background: #fff !important; margin: 0 !important; padding: 0 !important; }
  body > *:not(.badge-print) { display: none !important; }
  .badge-print { display: block !important; }
  .badge-print .kbadge { break-after: avoid; break-inside: avoid; page-break-inside: avoid; }
}
`;
}
