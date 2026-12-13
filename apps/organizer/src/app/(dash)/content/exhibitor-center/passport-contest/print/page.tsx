import Link from 'next/link';
import { boothQrPayload, formatBoothCode } from '@kgc/shared';
import { requireOrganizer } from '@/lib/auth';
import { loadBoothCodes, loadContestBooths } from '@/lib/passport-contest';
import { QR_QUIET_ZONE, qrPath } from '@/lib/qr';
import { PageHeader, Panel } from '../../../../ui';
import { PrintCodesButton } from '../contest-forms';

export const dynamic = 'force-dynamic';

/**
 * Passport Contest › Print booth codes.
 *
 * One card per booth with a code: the QR (`kgc-booth:<code>`), the company,
 * the booth number and the code in letters for typing. Two cards to a sheet,
 * sized to fit both A4 and Letter. Printed by the browser, like the badges:
 * no PDF library, and the QR is vector SVG so it is as sharp as the printer.
 *
 * Level Q error correction: the card is read off a table at arm's length
 * under hall lighting, and Q survives a glare spot or a coffee ring.
 */
export default async function PrintBoothCodesPage() {
  await requireOrganizer();
  const [booths, codes] = await Promise.all([loadContestBooths(), loadBoothCodes()]);
  const cards = booths.flatMap((b) => {
    const code = codes.get(b.id);
    return code ? [{ ...b, code }] : [];
  });
  const without = booths.length - cards.length;

  return (
    <>
      <style>{`
        .booth-sheet { display: grid; gap: 16px; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); }
        .booth-card {
          align-items: center;
          border: 1px solid var(--hairline);
          border-radius: 6px;
          display: flex;
          flex-direction: column;
          padding: 24px 20px;
          text-align: center;
        }
        .booth-card svg { height: auto; max-width: 260px; width: 100%; }
        .booth-card__name { font-size: 22px; font-weight: 600; margin: 14px 0 2px; }
        .booth-card__booth { color: var(--muted); font-size: 15px; margin: 0; }
        .booth-card__code {
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          font-size: 26px;
          font-weight: 600;
          letter-spacing: 3px;
          margin: 14px 0 6px;
        }
        .booth-card__how { font-size: 13px; line-height: 1.4; margin: 0; max-width: 300px; }
        @media print {
          @page { margin: 0.5in; }
          body * { visibility: hidden; }
          .booth-sheet, .booth-sheet * { visibility: visible; }
          .booth-sheet { display: block; left: 0; position: absolute; top: 0; width: 100%; }
          .booth-card {
            border-color: #999;
            box-sizing: border-box;
            break-inside: avoid;
            height: 4.6in;
            justify-content: center;
            margin: 0 0 0.3in;
            page-break-inside: avoid;
          }
          .booth-card:nth-child(2n) { break-after: page; page-break-after: always; }
          .booth-card svg { max-width: 2.6in; }
        }
      `}</style>

      <PageHeader
        title="Print booth codes"
        actions={<PrintCodesButton count={cards.length} />}
        links={[
          <Link key="p" href="/content/exhibitor-center/passport-contest">
            Passport Contest
          </Link>,
        ]}
      />

      {without > 0 ? (
        <Panel>
          <p className="body-2" style={{ margin: 0 }}>
            {without} {without === 1 ? 'booth has' : 'booths have'} no code yet and {without === 1 ? 'is' : 'are'} not on
            this sheet. Make codes on the <Link href="/content/exhibitor-center/passport-contest">Passport Contest</Link>{' '}
            page first.
          </p>
        </Panel>
      ) : null}

      {cards.length === 0 ? (
        <Panel>
          <p className="body-2" style={{ margin: 0 }}>No booth has a code yet, so there is nothing to print.</p>
        </Panel>
      ) : (
        <div className="booth-sheet">
          {cards.map((b) => {
            const { d, size } = qrPath(boothQrPayload(b.code), 'Q');
            const box = size + QR_QUIET_ZONE * 2;
            return (
              <div className="booth-card" key={b.id}>
                <svg
                  viewBox={`${-QR_QUIET_ZONE} ${-QR_QUIET_ZONE} ${box} ${box}`}
                  role="img"
                  aria-label={`Booth code for ${b.name}`}
                  shapeRendering="crispEdges"
                >
                  <rect x={-QR_QUIET_ZONE} y={-QR_QUIET_ZONE} width={box} height={box} fill="#fff" />
                  <path d={d} fill="#000" />
                </svg>
                <p className="booth-card__name">{b.name}</p>
                <p className="booth-card__booth">{b.booth ? `Booth ${b.booth}` : 'Booth number to come'}</p>
                <p className="booth-card__code">{formatBoothCode(b.code)}</p>
                <p className="booth-card__how">
                  Scan with the KGC app to stamp your passport: Me or People, then Scan. Or type the code.
                </p>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
