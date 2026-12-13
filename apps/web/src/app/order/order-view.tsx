import { ScrollToTop } from '@/components/scroll-to-top';
import { QrCode } from '@/components/qr-code';
import { PassTilt } from '@/components/pass-tilt';
import type { SiteEvent } from '@/lib/data';
import { APP_URL, SITE } from '@/lib/site';
import Link from 'next/link';
import type React from 'react';
import { MERCH_PICKUP_NOTE, merchLineLabel, sponsoredByLabel, type MerchLine } from '@kgc/shared';
import { bannerTapPath } from '@/lib/sponsor-banner-web-core';

/** The one sponsor banner the confirmation can carry (T566). Data only; picked and counted by the caller. */
export interface OrderBanner {
  id: string;
  sponsorName: string;
  imageURL: string;
  alt: string;
}

/** `https://app.example.org` → `app.example.org`. */
const appHost = APP_URL?.replace(/^https?:\/\//, '') ?? '';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * `2027-05-03` + `2027-05-07` → `{ days: '3–7', rest: 'May 2027' }`, for the
 * large date on the stub. Null when the span crosses a month or either date is
 * not a plain ISO day, and the stub prints `datesShort` instead.
 */
function stubDates(start: string, end: string): { days: string; rest: string } | null {
  const a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(start);
  const b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(end || start);
  if (!a || !b || a[1] !== b[1] || a[2] !== b[2]) return null;
  const month = MONTHS[Number(a[2]) - 1];
  if (!month) return null;
  const from = Number(a[3]);
  const to = Number(b[3]);
  return { days: from === to ? `${from}` : `${from}–${to}`, rest: `${month} ${a[1]}` };
}

/** What the confirmation needs from a registration. `FulfilledRegistration` satisfies it. */
export interface OrderViewRegistration {
  registrationId: string;
  email: string;
  name?: string;
  ticketType?: string;
}

/**
 * The order confirmation itself, with no data access of its own.
 *
 * `/order/[token]` renders it for a real buyer; `/ticket/bought` renders it
 * with fixed sample data so the team can see the screen without buying. Both
 * go through this one component so the preview cannot drift from what a buyer
 * is shown.
 *
 * ── The pass, and why the page is shaped like one ───────────────────────────
 *
 * The order renders as an admission ticket: a main panel carrying who and
 * where, and a perforated stub carrying the part you present. The tear line is not
 * decoration. It marks the real division on this page between the part that is
 * a record and the part you hand over.
 *
 * ── What is *not* on this page ──────────────────────────────────────────────
 *
 * No claim code and no temporary password (owner, 2026-09-26). The desk finds
 * people by email, and session pages sign in with an emailed code, so neither
 * earned its place on a page that gets forwarded and screenshotted.
 *
 * No `qrSecret` either. When the stub shows a QR it encodes `APP_URL` and
 * nothing else. The badge QR stays in Firestore for the app to fetch once the
 * attendee has actually authenticated. See `src/lib/qr.ts`.
 */
export function OrderView({
  ev,
  reg,
  merch = [],
  merchUrl,
  merchJustBought = false,
  banner,
  transfer,
}: {
  /** The holder's Transfer this ticket panel (T567), when transfers are open. */
  transfer?: React.ReactNode;
  ev: SiteEvent;
  reg: OrderViewRegistration;
  /** Merch this person bought, on any order (T380). */
  merch?: MerchLine[];
  /** `/tickets/merch?t=…`, while any item is on sale. */
  merchUrl?: string;
  /** Back from a merch-only payment, which the webhook may still be recording. */
  merchJustBought?: boolean;
  /** A sponsor banner for the `registration` placement. Absent on the preview. */
  banner?: OrderBanner | null;
}) {
  /*
   * `name` and `ticketType` are both optional on `RegistrationDoc`, and not
   * merely in theory: a registration imported from a Whova CSV can arrive with
   * no name at all. The address stands in for the name, and "Registered" for a
   * tier nobody recorded.
   *
   * `trim()` on top of that because the name comes from a text input, and "  "
   * is a value a buyer can submit.
   */
  const attendeeName = reg.name?.trim() ?? '';
  const firstName = attendeeName.split(/\s+/)[0] ?? '';
  const tier = reg.ticketType ?? 'Registered';

  const when = stubDates(ev.startDate, ev.endDate);
  // "Jay Conference Bryant Park, New York" → the place, with the city on a line under it.
  const [venuePlace, ...venueRest] = ev.venueShort.split(',');
  const venueCity = venueRest.join(',').trim();

  return (
    <section className="order-page">
      {/*
        The buyer arrives here from a `redirect()` in the checkout server
        action, which is a soft navigation. Without this they land at whatever
        scroll offset the tickets page was at. See `components/scroll-to-top.tsx`.
      */}
      <ScrollToTop />
      <div className="wrap narrow order-wrap">
        <p className="eyebrow">Confirmed</p>
        <h1 className="order-headline">
          {firstName ? `You’re in, ${firstName}.` : 'You’re registered for KGC 2027.'}
        </h1>

        <p className="notice">
          Check your email for a receipt.
        </p>

        <PassTilt>
          <div className="pass">
            <div className="pass-main">
              {/* Decoration only: the event name is the kicker right below it. */}
              <img className="pass-watermark" src="/kgc/cropped-White-Wordmark-2.png" alt="" />
              <p className="pass-kicker">{ev.name}</p>
              <p className="pass-name">{attendeeName || reg.email}</p>
              <p className="pass-tier">{tier}</p>

              <dl className="pass-facts">
                <div>
                  <dt>Dates</dt>
                  <dd>{ev.datesShort}</dd>
                </div>
                <div>
                  <dt>Venue</dt>
                  <dd>
                    {venuePlace}
                    {venueCity ? <span className="pass-small">{venueCity}</span> : null}
                  </dd>
                </div>
              </dl>

              <dl className="pass-issued">
                <dt>Issued to</dt>
                <dd>{reg.email}</dd>
              </dl>
            </div>

            {/*
              The stub is what a real one is: the part that survives being torn
              off, so it repeats the few things that matter at the door on its
              own. The event, "admit one" and the tier, the dates set large, and
              the registration number running up the edge like a serial.
            */}
            <div className="pass-stub">
              <p className="pass-stub-head">
                <img
                  className="pass-stub-mark"
                  src="/kgc/cropped-White-Wordmark-2.png"
                  alt={ev.shortName || 'KGC'}
                />
                <span className="pass-stub-year">{ev.year}</span>
              </p>

              <p className="pass-admit">Admit one</p>
              <p className="pass-stub-tier">{tier}</p>

              <p className="pass-stub-date">
                {when ? (
                  <>
                    <span className="pass-stub-days">{when.days}</span>
                    <span className="pass-stub-month">{when.rest}</span>
                  </>
                ) : (
                  <span className="pass-stub-month">{ev.datesShort}</span>
                )}
              </p>

              {APP_URL ? (
                <>
                  <div className="pass-qr-tile">
                    <QrCode
                      value={APP_URL}
                      size={120}
                      title={`Scan to open the KGC app at ${appHost}`}
                      className="pass-qr"
                    />
                  </div>
                  {/*
                    The destination in text as well as in the symbol. A screen
                    reader user cannot point a camera at a QR code.
                  */}
                  <p className="pass-stub-label">
                    Get the app
                    <a href={APP_URL} target="_blank" rel="noreferrer">
                      {appHost}
                    </a>
                  </p>
                </>
              ) : null}

              <p className="pass-serial">
                <span className="sr-only">Registration </span>
                {reg.registrationId}
              </p>
            </div>

            {/* The foil: a colour sheen, glitter and a glare, all moved by a
                finger, the mouse or the phone's tilt through `PassTilt`.
                Purely visual. */}
            <span className="pass-foil" aria-hidden="true" />
            <span className="pass-glitter" aria-hidden="true" />
            <span className="pass-glare" aria-hidden="true" />
          </div>
        </PassTilt>

        {(merch.length > 0 || merchUrl || merchJustBought) && (
          <div className="order-merch">
            <h2 style={{ fontSize: '1.1rem', margin: 0 }}>Merch</h2>
            {merchJustBought && <p className="notice">Thanks for your merch order. A receipt is on its way.</p>}
            {merch.length > 0 && (
              <>
                <ul>
                  {merch.map((l, i) => (
                    <li key={`${l.itemId}-${l.optionId ?? ''}-${l.size ?? ''}-${i}`}>
                      {merchLineLabel(l)} × {l.quantity}
                    </li>
                  ))}
                </ul>
                <p className="hint">{MERCH_PICKUP_NOTE}</p>
              </>
            )}
            {merchUrl && (
              <p>
                <Link href={merchUrl} className="btn btn-ghost-quiet btn-sm">
                  {merch.length > 0 ? 'Buy more merch' : 'Buy KGC merch'}
                </Link>
              </p>
            )}
          </div>
        )}

        {transfer}

        {banner ? (
          <aside className="order-sponsor" aria-label="Sponsor">
            <a href={bannerTapPath(banner.id)} rel="sponsored nofollow noopener" target="_blank">
              {/* A Firebase Storage upload; next/image has no remote hosts configured. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={banner.imageURL} alt={banner.alt} width={1200} height={300} loading="lazy" />
            </a>
            {banner.sponsorName ? <p className="order-sponsor-caption">{sponsoredByLabel(banner.sponsorName)}</p> : null}
          </aside>
        ) : null}

        <p className="muted order-fine">
          Questions about your ticket:{' '}
          <a href={`mailto:${SITE.contactEmail}`}>{SITE.contactEmail}</a>.
        </p>
      </div>
    </section>
  );
}

/**
 * A link to a ticket that is no longer valid: refunded, disputed, cancelled by
 * an organizer, or handed on to somebody else.
 *
 * The link in the confirmation email keeps working after a refund, so this is
 * what it opens. Showing the pass there would tell the holder the ticket is
 * still good when the door will refuse it (T135, S4).
 */
export function OrderVoidView({ reg }: { reg: OrderViewRegistration & { status?: string } }) {
  const transferred = reg.status === 'transferred';
  return (
    <section className="order-page">
      <ScrollToTop />
      <div className="wrap narrow order-wrap">
        <p className="eyebrow">{transferred ? 'Transferred' : 'Cancelled'}</p>
        <h1 className="order-headline">
          {transferred ? 'This ticket now belongs to someone else.' : 'This ticket was cancelled.'}
        </h1>
        <p className="notice">
          {transferred
            ? `The ticket issued to ${reg.email} was transferred, so it will not get you in. The new holder has their own link.`
            : `The ticket issued to ${reg.email} is no longer valid and will not get you in. If the order was refunded, the money goes back to the card you paid with.`}
        </p>
        <p className="muted order-fine">
          If you think this is a mistake, email{' '}
          <a href={`mailto:${SITE.contactEmail}`}>{SITE.contactEmail}</a>.
        </p>
      </div>
    </section>
  );
}
