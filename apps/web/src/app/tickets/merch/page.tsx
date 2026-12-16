import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { MerchItem } from '@kgc/shared';
import { MERCH_PICKUP_NOTE } from '@kgc/shared';
import { activeMerch } from '@/lib/merch';
import { readOrderToken } from '@/lib/order-token';
import { getRegistration } from '@/lib/registrations';
import { SITE } from '@/lib/site';
import { stripeEnabled } from '@/lib/stripe';
import { formatPrice } from '@/lib/tickets';
import { FindMyTicket } from './find-my-ticket';
import { MerchForm } from './merch-form';

export const metadata: Metadata = {
  title: 'KGC merch',
  robots: { index: false, follow: false, nocache: true, noarchive: true },
};

export const dynamic = 'force-dynamic';

/**
 * Merch for people who already have a ticket (T380). Reached from the order
 * page, `/order/{token}`, or a confirmation email's button, both of which
 * carry the holder's token; hidden (404) while no item is switched on.
 *
 * Without a token (T582) it shows what is on sale, read-only, and "Find my
 * ticket", which emails a ticket holder their own link.
 */
export default async function MerchPage({
  searchParams,
}: {
  searchParams: Promise<{ t?: string; cancelled?: string }>;
}) {
  const items = await activeMerch();
  if (items.length === 0) notFound();
  const { t = '', cancelled } = await searchParams;
  const payload = readOrderToken(t);
  const reg = payload ? await getRegistration(payload.rid) : null;
  const holder = reg && (!reg.status || reg.status === 'active') ? reg : null;

  return (
    <section className="band">
      <div className="wrap narrow">
        <h1 style={{ fontSize: '1.6rem' }}>KGC merch</h1>
        {cancelled && <p className="notice warn">Checkout was cancelled. Nothing was charged.</p>}
        {holder ? (
          <>
            <p>
              For {holder.name || holder.email}, with your {holder.ticketType} ticket.
            </p>
            <MerchForm items={items} token={t} stripeReady={stripeEnabled()} />
          </>
        ) : (
          <>
            <p>
              Merch is for ticket holders and is bought with your ticket. Open this page from the link in your
              confirmation email, or use Find my ticket below.
            </p>
            <MerchShowcase items={items} />
            <FindMyTicket />
            <p className="hint" style={{ marginTop: 16 }}>
              No ticket yet? Add merch when you <Link href="/tickets">buy one</Link>. Questions? Write to{' '}
              <a href={`mailto:${SITE.contactEmail}`}>{SITE.contactEmail}</a>.
            </p>
          </>
        )}
      </div>
    </section>
  );
}

/** What is on sale, with prices, designs and sizes. Nothing to choose here. */
function MerchShowcase({ items }: { items: MerchItem[] }) {
  return (
    <section className="merch" aria-labelledby="merch-title">
      <h2 className="merch-title" id="merch-title">
        On sale
      </h2>
      <p className="hint merch-pickup">{MERCH_PICKUP_NOTE}</p>
      {items.map((item) => (
        <div className="merch-item merch-item-static" key={item.id}>
          {item.imageUrl ? (
            <img className="merch-image" src={item.imageUrl} alt="" />
          ) : (
            <span className="merch-image merch-image-empty" aria-hidden="true">
              {item.name.slice(0, 1)}
            </span>
          )}
          <div className="merch-body">
            <p className="merch-name">
              <span>{item.name}</span>
              <span className="merch-price">{formatPrice(item.priceCents, item.currency)}</span>
            </p>
            {item.options.length > 0 && (
              <p className="hint merch-detail">Designs: {item.options.map((o) => o.label).join(', ')}</p>
            )}
            {item.sizes.length > 0 && <p className="hint merch-detail">Sizes: {item.sizes.join(', ')}</p>}
          </div>
        </div>
      ))}
    </section>
  );
}
