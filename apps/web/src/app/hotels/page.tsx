import type { Metadata } from 'next';
import Link from 'next/link';
import { TIME_ZONE, bookByText, dayKey } from '@kgc/shared';
import { listPublicHotels, siteEvent } from '@/lib/data';
import { SITE } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Hotels',
  description: 'Hotels near Bryant Park for the Knowledge Graph Conference 2027, with booking links.',
};

/** Reused for up to thirty seconds, like `/documents`. */
export const revalidate = 30;

/** The `/documents` row, with a booking button where that page prints the host. */
const HOTEL_ROW_CSS = `
.hotel-card { flex-wrap: wrap; align-items: center; padding: 20px; }
.hotel-card .doc-body { flex: 1 1 0%; overflow-wrap: anywhere; }
.hotel-card .doc-body h2 { margin: 0; font-size: 1.15rem; line-height: 1.35; }
.hotel-book { flex: 0 0 200px; margin-left: 16px; text-align: center; }
.hotel-book .btn { display: block; }
.hotel-book .doc-host { margin: 8px 0 0; }
@media (width <= 700px) {
  .hotel-card .doc-body { flex-basis: 100%; }
  .hotel-book { flex-basis: 100%; margin: 4px 0 0; }
}
`;

/**
 * `/hotels`: the booking links from the dashboard's Content › Hotels (T610).
 * Hidden hotels never reach this page; `listPublicHotels` drops them.
 */
export default async function HotelsPage() {
  const [hotels, ev] = await Promise.all([listPublicHotels(), siteEvent()]);
  const today = dayKey(Date.now(), TIME_ZONE);

  return (
    <section>
      <style>{HOTEL_ROW_CSS}</style>
      <div className="wrap narrow">
        <h1>Hotels</h1>
        {hotels.length === 0 ? (
          <>
            <p className="lede">
              Hotels for {SITE.shortName} {SITE.year} are not listed yet.
            </p>
            <p>
              The conference is {ev.datesShort} at {ev.venueShort}. See{' '}
              <Link href="/about">venue and travel</Link> for how to get there, or email{' '}
              <a href="mailto:contact@knowledgegraph.tech">contact@knowledgegraph.tech</a>{' '}
              with a question about where to stay.
            </p>
          </>
        ) : (
          <>
            <p className="lede">
              Places to stay for {SITE.shortName} {SITE.year}, {ev.datesShort} at {ev.venueShort}.
            </p>
            <ul className="doc-list">
              {hotels.map((h) => {
                const bookBy = bookByText(h.bookBy, today);
                return (
                  <li className="doc-card hotel-card" key={h.id}>
                    <div className="doc-body">
                      <h2>{h.name}</h2>
                      {h.address && <p className="doc-desc">{h.address}</p>}
                      {h.rate && <p className="doc-desc">{h.rate}</p>}
                      {bookBy && <p className="doc-desc">{bookBy}</p>}
                      {h.note && <p className="doc-desc">{h.note}</p>}
                    </div>
                    <div className="hotel-book">
                      <a
                        className="btn btn-primary"
                        href={h.url}
                        target="_blank"
                        rel="noreferrer noopener"
                        aria-label={`Book at ${h.name}`}
                      >
                        Book
                      </a>
                      <p className="doc-host">{h.host}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
