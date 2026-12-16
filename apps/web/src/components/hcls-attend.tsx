import Link from 'next/link';
import { HCLS_DAY, HCLS_TICKETS } from '@kgc/scripts/src/lib/hcls-ticket';

/**
 * How to get into the symposium (T583). There is no HCLS ticket: since Thomas's
 * decision on Dec 9 it comes with Workshops, and All Access includes it too.
 *
 * Each ticket links straight to its checkout while sales are open. With sales
 * closed the names stay and the links go, the same rule the hero's "Grab a
 * seat now" follows, because /tickets then says sales are closed.
 */
export function HclsAttend({ salesOpen }: { salesOpen: boolean }) {
  const [workshops, allAccess] = HCLS_TICKETS.map((t) =>
    salesOpen ? (
      <Link key={t.id} href={`/tickets/checkout?tier=${t.id}`}>
        {t.name}
      </Link>
    ) : (
      t.name
    ),
  );
  return (
    <p className="hcls-attend" style={{ margin: '12px 0 0' }}>
      The symposium is on {HCLS_DAY}. It comes with the {workshops} ticket, and with {allAccess}.
    </p>
  );
}
