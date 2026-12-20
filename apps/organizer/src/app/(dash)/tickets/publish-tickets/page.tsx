import Link from 'next/link';
import { requireOrganizer } from '@/lib/auth';
import { listOrders, listTicketTypes, money } from '@/lib/commerce';
import { getForm } from '@/lib/question-forms';
import { stripeStatus } from '@/lib/stripe';
import { SETTINGS_KEYS, readSettings } from '@/lib/settings';
import { publicUrl } from '@/lib/webpages';
import { setSiteVisibilityAction } from '../../marketing/event-website/actions';
import { emailEnabled } from '@kgc/scripts/src/lib/email';
import { Banner, GapPanel, PageHeader, Panel, StatTiles, Table, Tag } from '../../ui';
import { wrapCol } from '../wrap-col';
import { salesWindowText } from '@/lib/sales-window';

export const dynamic = 'force-dynamic';

/**
 * Tickets › Publish Tickets.
 *
 * ── There is no publish button, and that is the finding, not the gap ───────
 *
 * Whova has a publish step because Whova hosts your registration page: nothing
 * is reachable until you press it. Here, `visible: true` on a ticket type puts
 * it on the public page at the next request, with no deploy and no switch — so
 * a button labelled &ldquo;Publish&rdquo; would either do nothing or be a
 * fourth place that decides whether a tier is on sale. Three is already one
 * too many.
 *
 * What Whova&rsquo;s publish step is actually *for* is the moment before: the
 * last check that the thing about to become reachable is not embarrassing or
 * broken. That is computable, and it is what this screen does.
 *
 * ── Blocking versus advisory ───────────────────────────────────────────────
 *
 * A blocker means somebody will hand over money and something will go wrong: no
 * confirmation email, no payment processor, a free ticket published by mistake.
 * A warning means it will work and look unfinished. Mixing the two into one
 * &ldquo;ready&rdquo; light is how a real blocker gets ignored.
 */

interface Check {
  label: string;
  detail: React.ReactNode;
  state: 'pass' | 'warn' | 'fail';
}

export default async function PublishTicketsPage() {
  await requireOrganizer();

  const [tickets, orders, form, branding] = await Promise.all([
    listTicketTypes(),
    listOrders(),
    getForm('attendee'),
    readSettings(SETTINGS_KEYS.branding),
  ]);
  const salesOpen = branding.showTickets;
  const stripe = stripeStatus();

  const attendee = tickets.filter((t) => t.audience === 'attendee');
  const listed = attendee.filter((t) => t.visible);
  const now = Date.now();

  const openNow = listed.filter(
    (t) =>
      !(t.salesOpenAt && new Date(t.salesOpenAt).getTime() > now) &&
      !(t.salesCloseAt && new Date(t.salesCloseAt).getTime() < now) &&
      !(typeof t.quantityTotal === 'number' && t.quantitySold >= t.quantityTotal) &&
      !t.offSale,
  );

  const freeAndVisible = listed.filter((t) => t.priceCents === 0);
  const noTagline = listed.filter((t) => !t.tagline);
  const noIncludes = listed.filter((t) => (t.includes ?? []).length === 0);
  const demoOrders = orders.filter((o) => o.channel === 'demo').length;

  const checks: Check[] = [
    {
      label: 'A ticket is on sale',
      state: openNow.length > 0 ? 'pass' : 'fail',
      detail:
        openNow.length > 0 ? (
          <>
            {openNow.length} of {attendee.length} attendee tiers are listed, inside their sales
            window and not sold out.
          </>
        ) : (
          <>
            Nothing is buyable right now. Every tier is hidden, outside its window, or at capacity.{' '}
            <Link href="/tickets/ticket-setup/1-1-create-tickets">Check the catalogue</Link>.
          </>
        ),
    },
    {
      label: 'A payment processor is configured',
      // From whichever Stripe key the dashboard holds (T599). Production holds
      // only the restricted discounts key, and the secret-key check failed
      // this row while live sales went through.
      state: stripe.mode === 'live' ? 'pass' : stripe.mode === 'test' ? 'warn' : 'fail',
      detail: stripe.mode === 'none' ? (
        /*
          This check used to say purchases "complete as clearly-labelled demos
          taking no money". That branch was deleted on 2026-08-31 and the claim
          outlived it, which made this the worst possible wrong sentence: a
          pre-flight telling an organizer that sales work when the site refuses
          every one of them. It fails closed now, and this says so.
        */
        <>
          The dashboard holds no Stripe key, so no payment processor is connected and nothing
          can be bought. The pay button on the ticket page is disabled.
        </>
      ) : stripe.mode === 'live' ? (
        <>Live key. Cards will be charged.</>
      ) : (
        <>
          Stripe is in test mode. Real cards are declined and test cards take no money. Switch to
          live before selling.
        </>
      ),
    },
    {
      label: 'Confirmation email can send',
      state: emailEnabled() ? 'pass' : 'fail',
      detail: emailEnabled() ? (
        <>
          Each buyer is emailed a confirmation with a link to their ticket.
        </>
      ) : (
        <>
          No email provider is connected, so a buyer gets a ticket and{' '}
          <strong>no confirmation email</strong>.
        </>
      ),
    },
    {
      label: 'No free ticket is publicly listed',
      state: freeAndVisible.length === 0 ? 'pass' : 'fail',
      detail:
        freeAndVisible.length === 0 ? (
          <>Nothing on the public page is priced at zero.</>
        ) : (
          <>
            {freeAndVisible.map((t) => t.name).join(', ')} {freeAndVisible.length === 1 ? 'is' : 'are'}{' '}
            listed at no charge. A comp rate belongs hidden. It stays purchasable by direct link.
          </>
        ),
    },
    {
      label: 'Registration questions',
      state: form.fields.length === 0 ? 'warn' : form.active ? 'pass' : 'warn',
      detail:
        form.fields.length === 0 ? (
          <>
            No questions are asked.{' '}
            <Link href="/tickets/ticket-setup/1-2-question-forms">Add dietary and accessibility questions</Link>{' '}
            before you sell.
          </>
        ) : form.active ? (
          <>{form.fields.length} questions are asked before checkout.</>
        ) : (
          <>
            {form.fields.length} questions are written but switched off, so nobody is asked. Turn
            them on before the first sale.
          </>
        ),
    },
    {
      label: 'Every listed tier explains itself',
      state: noTagline.length + noIncludes.length === 0 ? 'pass' : 'warn',
      detail:
        noTagline.length + noIncludes.length === 0 ? (
          <>Each listed tier has a tagline and an inclusion list.</>
        ) : (
          <>
            {noIncludes.length > 0 && (
              <>
                {noIncludes.length} listed{' '}
                {noIncludes.length === 1 ? 'tier has' : 'tiers have'} no inclusion list, so the page
                shows a price with nothing under it.{' '}
              </>
            )}
            {noTagline.length > 0 && <>{noTagline.length} have no tagline.</>}
          </>
        ),
    },
    {
      label: 'Demo orders are distinguishable',
      state: demoOrders === 0 ? 'pass' : 'warn',
      detail:
        demoOrders === 0 ? (
          <>No demo orders in the ledger.</>
        ) : (
          <>
            {demoOrders} demo {demoOrders === 1 ? 'order is' : 'orders are'} in the ledger. They
            are left out of every sales figure.
          </>
        ),
    },
  ];

  const blockers = checks.filter((c) => c.state === 'fail');
  const warnings = checks.filter((c) => c.state === 'warn');

  return (
    <>
      <PageHeader
        title="Publish Tickets"
        info={
          <>
            <strong>Ticket sales switch</strong>
            <p>
              While ticket sales are open, a ticket goes on sale as soon as it is listed in Create &
              Edit Tickets. Use the checks below before you open sales or list one.
            </p>
          </>
        }
        tags={
          blockers.length > 0 ? (
            <Tag color="red" fill="solid">
              {blockers.length} blocking
            </Tag>
          ) : warnings.length > 0 ? (
            <Tag color="orange">{warnings.length} to look at</Tag>
          ) : (
            <Tag color="green" fill="outline">
              ready
            </Tag>
          )
        }
        links={[
          <a key="v" href={publicUrl('/tickets')} target="_blank" rel="noreferrer">
            The live page ↗
          </a>,
          <Link key="c" href="/tickets/ticket-setup/1-1-create-tickets">
            Create & Edit Tickets
          </Link>,
          <Link key="p" href="/publish">
            Publish the event
          </Link>,
        ]}
      />

      {blockers.length > 0 && (
        <Banner kind="danger">
          <strong>
            {blockers.length} blocking {blockers.length === 1 ? 'problem' : 'problems'} on the live
            ticket page.
          </strong>{' '}
          {salesOpen ? 'Tickets are on sale now' : 'Fix before opening sales'}, or somebody can hand over money while{' '}
          {blockers.length === 1 ? 'this is' : 'these are'} unfixed. Each one is marked{' '}
          <strong>stop</strong> in the pre-flight below.
        </Banner>
      )}

      <Panel>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <h2 style={{ fontSize: 15, margin: 0 }}>Ticket sales on the website</h2>
          <Tag color={salesOpen ? 'green' : 'grey'} small>
            {salesOpen ? 'open' : 'closed'}
          </Tag>
          <form action={setSiteVisibilityAction} style={{ marginLeft: 'auto' }}>
            <input type="hidden" name="field" value="showTickets" />
            <input type="hidden" name="show" value={salesOpen ? '0' : '1'} />
            <button type="submit" className={`whova-btn-main ${salesOpen ? 'secondary' : 'primary'}`}>
              {salesOpen ? 'Close ticket sales' : 'Open ticket sales'}
            </button>
          </form>
        </div>
        <p className="muted" style={{ fontSize: 12, marginBottom: 0, marginTop: 10 }}>
          {salesOpen
            ? 'Listed tickets can be bought on the website.'
            : 'The website shows no prices and no "Register now" buttons, and the ticket pages say sales have not opened.'}{' '}
          A change reaches the website within a minute.
        </p>
      </Panel>

      <StatTiles
        tiles={[
          {
            label: 'Buyable now',
            value: salesOpen ? openNow.length : 0,
            sub: salesOpen ? `of ${attendee.length} tiers` : 'ticket sales are closed',
          },
          { label: 'Blocking', value: blockers.length, sub: blockers.length ? 'money will go wrong' : 'none' },
          { label: 'Warnings', value: warnings.length, sub: 'works, looks unfinished' },
          {
            label: 'Cheapest on sale',
            value: openNow.length
              ? money(Math.min(...openNow.map((t) => t.priceCents)), openNow[0].currency)
              : '—',
            sub: 'entry price a visitor sees',
          },
        ]}
      />

      <Panel>
        <h2 style={{ fontSize: 15, marginTop: 0 }}>Pre-flight</h2>
        <Table
          cols={[
            { key: 's', label: '', className: 'cell-xs' },
            { key: 'c', label: 'Check', className: 'cell-md' },
            { key: 'd', label: '', className: 'cell-fill' },
          ]}
          rows={wrapCol(checks.map((c) => [
            <Tag
              key="s"
              small
              color={c.state === 'pass' ? 'green' : c.state === 'warn' ? 'orange' : 'red'}
            >
              {c.state === 'pass' ? 'ok' : c.state === 'warn' ? 'look' : 'stop'}
            </Tag>,
            <strong key="c">{c.label}</strong>,
            <span key="d" style={{ fontSize: 13 }}>
              {c.detail}
            </span>,
          ]), 2)}
        />
        <p className="muted" style={{ fontSize: 12, marginTop: 10, marginBottom: 0 }}>
          <strong>stop</strong> means somebody will pay and something will go wrong.{' '}
          <strong>look</strong> means it will work and look unfinished.
        </p>
      </Panel>

      <Panel style={{ marginTop: 16 }}>
        <h2 style={{ fontSize: 15, marginTop: 0 }}>What a visitor can buy right now</h2>
        <Table
          cols={[
            { key: 'n', label: 'Tier', className: 'cell-md' },
            { key: 'p', label: 'Price', className: 'cell-sm' },
            { key: 'q', label: 'Left', className: 'cell-sm' },
            { key: 'w', label: 'Window', className: 'cell-fill' },
          ]}
          rows={openNow.map((t) => [
            t.name,
            money(t.priceCents, t.currency),
            typeof t.quantityTotal === 'number' ? (
              <span key="q">{t.quantityTotal - t.quantitySold}</span>
            ) : (
              <span key="q" className="muted">
                unlimited
              </span>
            ),
            <span key="w" className="muted" style={{ fontSize: 12 }}>
              {salesWindowText(t)}
            </span>,
          ])}
          empty="Nothing is buyable right now. See the pre-flight above."
        />
      </Panel>

      <GapPanel style={{ marginTop: 16 }}>
        <h2 style={{ fontSize: 15, marginTop: 0 }}>Not built here</h2>
        <ul className="muted" style={{ fontSize: 13, lineHeight: 1.7, marginBottom: 0 }}>
          <li>
            <strong>No scheduled go-live.</strong> &ldquo;Open sales at 09:00 on Monday&rdquo; is
            already expressible — set <code>salesOpenAt</code> on the tier, which is evaluated at
            read time on every request rather than by a job that has to run.
          </li>
          <li>
            <strong>No preview of an unpublished page.</strong> A hidden tier is purchasable by
            direct link, which is the closest thing and is genuinely useful for a negotiated rate.
            There is no staging copy of the site.
          </li>
          <li>
            <strong>Nothing here checks the exhibitor or sponsor pages.</strong> They have their own
            catalogues and their own readiness, and folding three audiences into one light would
            hide a blocker on the one you are not looking at.
          </li>
        </ul>
      </GapPanel>
    </>
  );
}
