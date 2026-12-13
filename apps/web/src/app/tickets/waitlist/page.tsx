import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { tierById } from '@/lib/catalogue';
import { ticketSalesOpen } from '@/lib/data';
import { registrationPolicy } from '@/lib/registration-policy';
import { TicketSalesClosed } from '../sales-closed';
import { JoinWaitlistForm } from './join-form';

export const metadata: Metadata = {
  title: 'Join the waitlist',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

/**
 * `/tickets/waitlist?tier={id}` (T567): the form behind Join waitlist on a
 * sold-out ticket. Only while the waitlist is on and the tier is sold out;
 * otherwise it says why and points back to the tickets.
 */
export default async function WaitlistPage({ searchParams }: { searchParams: Promise<{ tier?: string }> }) {
  if (!(await ticketSalesOpen())) return <TicketSalesClosed />;
  const [{ tier: tierId }, policy] = await Promise.all([searchParams, registrationPolicy()]);
  if (!policy.waitlistEnabled) notFound();
  const tier = await tierById(tierId ?? '');
  if (!tier || tier.unavailableReason === 'Not on public sale') notFound();

  return (
    <section className="band">
      <div className="wrap narrow">
        <p style={{ margin: '0 0 1rem' }}>
          <Link href="/tickets" className="btn btn-ghost-quiet btn-sm">
            ← All tickets
          </Link>
        </p>
        <h1 style={{ fontSize: '1.6rem' }}>Join the waitlist for {tier.name}</h1>
        {tier.onSale ? (
          <p className="notice">
            {tier.name} is on sale.{' '}
            <Link href={`/tickets/checkout?tier=${encodeURIComponent(tier.id)}`}>Buy it now</Link>.
          </p>
        ) : tier.unavailableReason !== 'Sold out' ? (
          <p className="notice warn">{tier.name} is not sold out, so it has no waitlist.</p>
        ) : (
          <>
            <p className="lede">
              This ticket is sold out. If a seat opens, we&rsquo;ll email you a link to buy it, and
              hold the seat for you for {policy.waitlistOfferHours} hours. Nothing is charged now.
            </p>
            <JoinWaitlistForm tierId={tier.id} tierName={tier.name} />
          </>
        )}
      </div>
    </section>
  );
}
