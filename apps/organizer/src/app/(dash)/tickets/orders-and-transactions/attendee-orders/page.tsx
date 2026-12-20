import Link from 'next/link';
import { requirePassphrase, requireOrganizer } from '@/lib/auth';
import { listOrders, money, purchaseDay, type OrderRow } from '@/lib/commerce';
import { ROUTES } from '@/lib/nav';
import { matchesOrderFilter, orderFilterOf, orderStatusLabel } from '@/lib/order-status-core';
import { stripeEnabled, stripeInvoiceUrl, stripeIsLive, stripePaymentUrl } from '@/lib/stripe';
import { Email, NotInputted, PER_PAGE, PageHeader, Pagination, Panel, SearchInput, Table, Tag, listParams, paginate, sortRows } from '../../../ui';
import { StripeModeTag } from '../../../stripe-mode-tag';
import { MarkPaidButton, RefundButton } from './order-actions';

export const dynamic = 'force-dynamic';

/**
 * Tickets › Orders and Transactions › Attendee Orders.
 *
 * The ledger. Every order, what it was for, what state it is in, and — for the
 * ones where it applies — a refund.
 *
 * ── This screen shows buyer PII ─────────────────────────────────────────────
 *
 * Names, email addresses and company names, plus a button that moves money. It
 * is behind `requireOrganizer()` and, off localhost, a passphrase; the refund
 * itself asks for that passphrase again. That is the current ceiling of what
 * this dashboard's auth can offer, and it is documented as insufficient in
 * `lib/auth.ts` — Google SSO with enforced MFA is the shipping design.
 *
 * ── Filtering is in memory ──────────────────────────────────────────────────
 *
 * One equality query on `eventId`, then search and sort in the server
 * component. The emulator does not enforce composite indexes, so a Firestore
 * `where` + `orderBy` here would pass locally and fail in production — a bug
 * that has shipped twice on this project. A conference's orders are in the low
 * thousands.
 */

function statusTag(o: OrderRow) {
  if (o.status === 'paid' && o.markedPaidBy) {
    // Visibly distinct from an ordinary paid order, because it is: the money
    // has not arrived. An organizer reconciling against Stripe needs to see
    // that difference on the row, not by opening the audit log.
    return (
      <Tag color="purple" fill="outline">
        paid out of band
      </Tag>
    );
  }
  // `cancelled` reads as "Not completed" or "Chargeback" (T357, `orderStatusLabel`).
  const { label, tone, hint } = orderStatusLabel(o);
  return (
    <>
      <Tag color={tone} fill="outline">
        {label}
      </Tag>
      {/*
        A line of text, not an InfoTip: the table wrapper scrolls sideways, which
        clips a bubble opened from the last rows (T359), and a phone has no hover.
      */}
      {hint ? (
        <div className="order-status-hint">
          {hint}
        </div>
      ) : null}
    </>
  );
}

export default async function AttendeeOrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireOrganizer();
  const sp = await searchParams;
  const { page, sort, baseParams } = listParams(sp);

  // Kept in both cases: the lower-cased copy does the matching, the typed one
  // goes back into the box, so searching for "Cornell" does not come back as
  // "cornell".
  const qRaw = String(sp.q ?? '').trim();
  const q = qRaw.toLowerCase();
  const status = String(sp.status ?? '').trim();

  const all = await listOrders();

  const filtered = all.filter((o) => {
    if (!matchesOrderFilter(o, status)) return false;
    if (!q) return true;
    return (
      // The Email Log links here with `?q=<order id>` (T274).
      o.id.toLowerCase() === q ||
      o.email.toLowerCase().includes(q) ||
      (o.buyerName ?? '').toLowerCase().includes(q) ||
      (o.companyName ?? '').toLowerCase().includes(q) ||
      (o.poNumber ?? '').toLowerCase().includes(q) ||
      o.ticketNames.join(' ').toLowerCase().includes(q) ||
      o.merchLabel.toLowerCase().includes(q)
    );
  });

  const sorted = sortRows(filtered, sort.by, sort.dir, {
    purchased: (o) => o.purchasedAt,
    buyer: (o) => o.buyerName ?? o.email,
    total: (o) => o.totalCents,
    net: (o) => o.netCents,
    status: (o) => o.status,
  });

  const rows = paginate(sorted, page, PER_PAGE);
  const needsPassphrase = requirePassphrase();

  /**
   * One count per status the ledger can actually be in.
   *
   * `partially_refunded` and `cancelled` were missing from this row, and their
   * absence was not neutral: a partial refund leaves the ticket valid, so those
   * orders are neither "paid" nor "refunded" and were reachable only by paging
   * through All. The two states an organizer most needs to isolate — money
   * partly returned, and a checkout that expired — were the two with no filter.
   *
   * `cancelled` is counted as two tabs (T357): "Not completed" for checkouts
   * that expired unpaid, and "Chargeback", shown only when there is one.
   */
  const counts = {
    all: all.length,
    paid: all.filter((o) => o.status === 'paid').length,
    pending: all.filter((o) => o.status === 'pending').length,
    partially_refunded: all.filter((o) => o.status === 'partially_refunded').length,
    refunded: all.filter((o) => o.status === 'refunded').length,
    not_completed: all.filter((o) => orderFilterOf(o) === 'not_completed').length,
    chargeback: all.filter((o) => orderFilterOf(o) === 'chargeback').length,
  };

  return (
    <>
      <PageHeader
        title="Attendee Orders"
        info={
          <>
            <strong>This screen shows buyer personal data</strong>
            <p>
              Names, email addresses and company names. The CSV export has the same data, without
              badge or claim codes.
              {stripeEnabled()
                ? ' A partial refund leaves the ticket valid. A full refund cancels it.'
                : ' Refunds need the full Stripe key, so issue them from the Stripe dashboard.'}
            </p>
          </>
        }
        actions={
          /*
            A plain link, not a form: a CSV download is a GET that changes
            nothing, and `download` plus the route's Content-Disposition is what
            makes the browser save it rather than render it. The registry entry
            it points at already existed and had no way in from this screen.
          */
          <a href="/export/orders" className="whova-btn-main secondary" download>
            Export CSV
          </a>
        }
        tags={
          <>
            <StripeModeTag />
            {stripeEnabled() ? null : <Tag color="grey">Refunds need the full Stripe key</Tag>}
          </>
        }
        links={[
          <Link key="s" href={ROUTES.ordersSummary}>
            Summary
          </Link>,
          <Link key="t" href={ROUTES.transactionHistory}>
            Transaction History
          </Link>,
        ]}
      />

      <Panel>
        {/*
          A real GET form, which it was not.

          `q` was read out of the query string and the box was rendered outside
          any form, so typing in it and pressing Enter did nothing at all — the
          search on the busiest money screen in the dashboard was decorative.
          The hidden inputs carry the other query parameters through, because a
          GET submit replaces the whole query string and would otherwise drop
          the status filter and the sort the organizer had chosen.
        */}
        <form
          method="get"
          style={{ alignItems: 'center', display: 'flex', gap: 12, marginBottom: 12 }}
        >
          {status ? <input type="hidden" name="status" value={status} /> : null}
          {sort.by ? <input type="hidden" name="sort" value={sort.by} /> : null}
          {sort.dir ? <input type="hidden" name="dir" value={sort.dir} /> : null}
          <SearchInput defaultValue={qRaw} placeholder="Name, email, company, PO number…" />
          <button type="submit" className="btn btn-default">
            Search
          </button>
          {q ? (
            <Link className="btn btn-default" href="?">
              Clear
            </Link>
          ) : null}
          <span style={{ flex: 1 }} />
          {(
            [
              ['', `All ${counts.all}`],
              ['paid', `Paid ${counts.paid}`],
              ['pending', `Unpaid ${counts.pending}`],
              ['partially_refunded', `Part refunded ${counts.partially_refunded}`],
              ['refunded', `Refunded ${counts.refunded}`],
              ['not_completed', `Not completed ${counts.not_completed}`],
              ...(counts.chargeback > 0 || status === 'chargeback'
                ? ([['chargeback', `Chargeback ${counts.chargeback}`]] as const)
                : []),
            ] as const
          ).map(([value, label]) => {
            const p = new URLSearchParams(baseParams);
            if (value) p.set('status', value);
            else p.delete('status');
            p.delete('page');
            return (
              <Link
                key={value || 'all'}
                className="row-link"
                href={`?${p.toString()}`}
                style={{
                  fontSize: 12,
                  fontWeight: status === value ? 700 : 400,
                  textDecoration: 'none',
                }}
              >
                {label}
              </Link>
            );
          })}
        </form>

        <Table
          sort={sort}
          rowKeys={rows.map((o) => o.id)}
          cols={[
            { key: 'buyer', label: 'Buyer', className: 'cell-fill', sortKey: 'buyer' },
            { key: 'ticket', label: 'Ticket', className: 'cell-md' },
            { key: 'total', label: 'Total', className: 'cell-sm', sortKey: 'total' },
            { key: 'net', label: 'Net', className: 'cell-sm', sortKey: 'net' },
            { key: 'status', label: 'Status', className: 'cell-sm', sortKey: 'status' },
            { key: 'when', label: 'Purchased', className: 'cell-sm', sortKey: 'purchased' },
            { key: 'act', label: '', className: 'cell-md' },
          ]}
          rows={rows.map((o) => [
            <div key="b">
              <div>{o.buyerName || <span className="muted">(no name)</span>}</div>
              <div className="muted" style={{ fontSize: 11 }}>
                <Email address={o.email} />
              </div>
              {o.companyName && (
                <div className="muted" style={{ fontSize: 11 }}>
                  {o.companyName}
                  {o.poNumber ? ` · PO ${o.poNumber}` : ''}
                </div>
              )}
            </div>,

            <div key="t">
              <div style={{ fontSize: 13 }}>
                {o.ticketNames.length > 0 ? (
                  o.ticketNames.join(', ')
                ) : o.merchOnly ? (
                  <span className="muted">Merch only</span>
                ) : (
                  <span className="muted">—</span>
                )}
              </div>
              {o.merchLabel && (
                <div style={{ fontSize: 12 }}>
                  <Tag color="blue" small>
                    merch
                  </Tag>{' '}
                  {o.merchLabel}
                </div>
              )}
              <div className="muted" style={{ fontSize: 11 }}>
                {o.channel === 'demo' ? (
                  <Tag color="grey" small>
                    test purchase
                  </Tag>
                ) : (
                  <>
                    {o.channel}
                    {o.seatCount > 1 ? ` · ${o.seatCount} seats` : ''}
                    {o.groupDiscountCents > 0 ? ' · group rate' : ''}
                    {o.promotionCode ? ` · ${o.promotionCode}` : ''}
                  </>
                )}
              </div>
            </div>,

            <div key="tot">
              {money(o.totalCents, o.currency)}
              {o.taxCents > 0 && (
                <div className="muted" style={{ fontSize: 11 }}>
                  incl. {money(o.taxCents, o.currency)} tax
                </div>
              )}
              {o.groupDiscountCents > 0 && (
                <div className="muted" style={{ fontSize: 11 }}>
                  after {money(o.groupDiscountCents, o.currency)} group discount
                </div>
              )}
            </div>,

            <div key="net">
              {o.refundedCents > 0 ? (
                <>
                  <strong>{money(o.netCents, o.currency)}</strong>
                  <div className="muted" style={{ fontSize: 11 }}>
                    −{money(o.refundedCents, o.currency)}
                  </div>
                </>
              ) : (
                money(o.netCents, o.currency)
              )}
            </div>,

            <div key="st">
              {statusTag(o)}
              {o.markedPaidBy && (
                <div className="muted" style={{ fontSize: 11 }}>
                  by <Email address={o.markedPaidBy} />
                </div>
              )}
            </div>,

            <span key="w" className="muted" style={{ fontSize: 12 }}>
              {purchaseDay(o.purchasedAt)}
            </span>,

            <div key="a" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {o.refundable && stripeEnabled() && (
                <RefundButton key={`RefundButton:${o.id}`}
                  orderId={o.id}
                  amountLabel={money(o.totalCents, o.currency)}
                  email={o.email}
                  needsPassphrase={needsPassphrase}
                  live={stripeIsLive()}
                />
              )}
              {o.channel === 'invoice' && o.status === 'pending' && (
                <MarkPaidButton key={`MarkPaidButton:${o.id}`}
                  orderId={o.id}
                  amountLabel={money(o.totalCents, o.currency)}
                  companyName={o.companyName ?? o.email}
                  seatCount={o.seatCount}
                  needsPassphrase={needsPassphrase}
                />
              )}
              {o.hostedInvoiceUrl && (
                <a
                  href={o.hostedInvoiceUrl}
                  target="_blank"
                  rel="noreferrer"
                  style={{ fontSize: 12 }}
                >
                  Invoice page ↗
                </a>
              )}
              {/*
                A deep link rather than a copied id. "Find this payment in
                Stripe" is the commonest thing an organizer wants from this
                screen and pasting a `pi_…` into a search box is friction that
                a href removes entirely.
              */}
              {o.stripePaymentIntentId && (
                <a
                  href={stripePaymentUrl(o.stripePaymentIntentId)}
                  target="_blank"
                  rel="noreferrer"
                  className="muted"
                  style={{ fontSize: 11 }}
                >
                  Stripe ↗
                </a>
              )}
              {o.stripeInvoiceId && !o.hostedInvoiceUrl && (
                <a
                  href={stripeInvoiceUrl(o.stripeInvoiceId)}
                  target="_blank"
                  rel="noreferrer"
                  className="muted"
                  style={{ fontSize: 11 }}
                >
                  Stripe invoice ↗
                </a>
              )}
            </div>,
          ])}
          empty={
            q || status ? 'No orders match that filter.' : <NotInputted what="orders" compact />
          }
        />

        <Pagination total={sorted.length} page={page} perPage={PER_PAGE} baseParams={baseParams} />
      </Panel>
    </>
  );
}
