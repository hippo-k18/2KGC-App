import Link from 'next/link';
import { TIME_ZONE } from '@kgc/shared';
import { expiresLabel } from '@kgc/scripts/src/lib/waitlist-core';
import { requireOrganizer } from '@/lib/auth';
import { listTicketTypes } from '@/lib/commerce';
import { ROUTES } from '@/lib/nav';
import { listTransfers, waitlistByTier } from '@/lib/registration-policy';
import { readSettings } from '@/lib/settings';
import { ConfirmButton } from '../../../form';
import { Email, GapPanel, NotInputted, PageHeader, Panel, Table, Tag } from '../../../ui';
import { removeWaitlistAction } from './actions';
import { OfferButton } from './offer-button';
import { PolicyForm } from './policy-form';

/** The calendar day in New York, so a row written at 22:00 does not read as tomorrow. */
const eventDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(d);

export const dynamic = 'force-dynamic';

/**
 * Tickets › Ticket Setup › 1.7 Registration Settings.
 *
 * Whova's version is a settings bag: when registration opens and closes, how
 * many tickets exist, whether a waitlist takes over, whether transfers are
 * allowed.
 *
 * Three of those are already enforced here, and they are enforced in the place
 * that matters — `catalogue.ts`'s `availability()`, evaluated at read time on
 * every request rather than stored as a boolean that needs a cron job to stay
 * true. `startCheckout` then refuses a tier that is not on sale, so the rule
 * holds even for someone who kept an old page open.
 *
 * Since T567 it also holds the two event-wide settings that are not per
 * ticket: attendee transfers (on, and a deadline) and the waitlist for
 * sold-out tickets (on, and how long an offered seat is held), with the
 * waitlist itself and the transfer history under them.
 *
 * The point of this screen is to show which settings are real, per tier, rather
 * than to offer a form for settings that would change nothing.
 */
export default async function RegistrationSettingsPage() {
  await requireOrganizer();
  const [tiers, policy, waitlist, transfers] = await Promise.all([
    listTicketTypes(),
    readSettings('registrationPolicy'),
    waitlistByTier(),
    listTransfers(),
  ]);
  const ATTENDEE = (rid: string) => `/attendees/manage-attendees/attendees?edit=${encodeURIComponent(rid)}`;
  const STATE_TAG = {
    waiting: <Tag color="grey" small>waiting</Tag>,
    offered: <Tag color="blue" small>seat held</Tag>,
    expired: <Tag color="orange" small>offer expired</Tag>,
    purchased: <Tag color="green" small>bought</Tag>,
    removed: <Tag color="grey" small>removed</Tag>,
  } as const;

  // The event's wall clock, not the UTC instant — see `TicketTypeRow`.
  const fmt = (local?: string) => (local ? local.slice(0, 10) : 'not set');

  return (
    <>
      <PageHeader
        title="1.7 Registration Settings"
        info={
          <>
            <strong>Settings are per ticket</strong>
            <p>
              Sales windows, capacity and visibility are set on each ticket in{' '}
              <Link href={ROUTES.createTickets}>Create & Edit Tickets</Link>. To close registration, close
              each ticket.
            </p>
          </>
        }
        links={[
          <Link key="c" href={ROUTES.createTickets}>
            Create & Edit Tickets
          </Link>,
          <Link key="p" href="/tickets/ticket-setup/1-4-registration-pages">
            Registration Pages
          </Link>,
          <Link key="a" href="/tickets/ticket-setup/1-6-abandoned-registration">
            Abandoned Registration
          </Link>,
        ]}
      />

      <Panel>
        <h2 style={{ fontSize: 15, marginTop: 0 }}>Settings on each ticket</h2>
        <Table
          cols={[
            { key: 'n', label: 'Ticket', className: 'cell-md' },
            { key: 'o', label: 'Opens', className: 'cell-sm' },
            { key: 'c', label: 'Closes', className: 'cell-sm' },
            { key: 'q', label: 'Capacity', className: 'cell-sm' },
            { key: 'v', label: 'Visibility', className: 'cell-fill' },
          ]}
          rows={tiers.map((t) => [
            t.name,
            fmt(t.salesOpenAtLocal),
            fmt(t.salesCloseAtLocal),
            typeof t.quantityTotal === 'number' ? (
              <span key="q">
                {t.quantitySold}/{t.quantityTotal}
              </span>
            ) : (
              <span key="q" className="muted">
                unlimited
              </span>
            ),
            t.visible ? (
              <Tag key="v" color="green" small>
                listed
              </Tag>
            ) : (
              <Tag key="v" color="grey" small>
                link only
              </Tag>
            ),
          ])}
          empty={
            <NotInputted
              what="ticket types"
              compact
              action={
                <Link className="btn btn-primary" href={ROUTES.createTickets}>
                  Create one
                </Link>
              }
            />
          }
        />
        <p className="muted" style={{ fontSize: 12, marginTop: 10, marginBottom: 0 }}>
          A ticket sells out when sold reaches capacity. Refunds do not lower the sold count. To
          correct it, edit the ticket in <Link href={ROUTES.createTickets}>1.1 Create & Edit Tickets</Link>.
        </p>
      </Panel>

      <Panel style={{ marginTop: 16 }}>
        <h2 style={{ fontSize: 15, marginTop: 0 }}>Ticket transfers and waitlist</h2>
        <PolicyForm values={policy} />
      </Panel>

      <Panel style={{ marginTop: 16 }}>
        <h2 style={{ fontSize: 15, marginTop: 0 }}>Waitlist</h2>
        <p className="muted" style={{ fontSize: 13 }}>
          Offering a seat holds it for {policy.waitlistOfferHours} hours and emails a link to buy it.
          Nobody else can buy a held seat. If they don&rsquo;t buy in time, the seat goes back on sale
          and you can offer it to the next person.
        </p>
        {waitlist.length === 0 ? (
          <NotInputted what="anyone on the waitlist" compact />
        ) : (
          waitlist.map((group) => (
            <div key={group.tierId} style={{ marginTop: 14 }}>
              <h3 style={{ fontSize: 14, margin: '0 0 6px' }}>
                {group.name}{' '}
                <span className="muted" style={{ fontWeight: 400 }}>
                  {group.free === null
                    ? 'no capacity limit'
                    : `${group.free} ${group.free === 1 ? 'seat' : 'seats'} free to offer`}
                  {group.held > 0 ? `, ${group.held} held` : ''}
                </span>
              </h3>
              <Table
                cols={[
                  { key: 'n', label: 'Person', className: 'cell-md' },
                  { key: 'j', label: 'Joined', className: 'cell-sm' },
                  { key: 's', label: 'Status', className: 'cell-md' },
                  { key: 'a', label: '', className: 'cell-fill' },
                ]}
                rowKeys={group.rows.map((r) => r.id)}
                rows={group.rows.map((r) => [
                  <span key="n">
                    <strong>{r.name}</strong>
                    <div className="muted" style={{ fontSize: 12 }}>
                      <Email address={r.email} />
                    </div>
                  </span>,
                  r.createdAtMs ? eventDay(new Date(r.createdAtMs)) : '',
                  <span key="s">
                    {STATE_TAG[r.state]}
                    {r.state === 'offered' && r.offerExpiresAtMs ? (
                      <div className="muted" style={{ fontSize: 12 }}>
                        until {expiresLabel(r.offerExpiresAtMs, TIME_ZONE)}
                      </div>
                    ) : null}
                  </span>,
                  r.state === 'waiting' || r.state === 'expired' || r.state === 'offered' ? (
                    <span key="a" style={{ display: 'inline-flex', gap: 10, alignItems: 'flex-start' }}>
                      {r.state !== 'offered' && group.free !== 0 ? (
                        <OfferButton id={r.id} label={r.state === 'expired' ? 'Offer again' : 'Offer a seat'} />
                      ) : null}
                      <ConfirmButton action={removeWaitlistAction} label="Remove" hidden={{ id: r.id }}>
                        {r.state === 'offered'
                          ? 'Takes them off the waitlist and puts the seat held for them back on sale. Their link stops working.'
                          : 'Takes them off the waitlist. They are not emailed.'}
                      </ConfirmButton>
                    </span>
                  ) : (
                    <span key="a" />
                  ),
                ])}
              />
            </div>
          ))
        )}
      </Panel>

      <Panel style={{ marginTop: 16 }}>
        <h2 style={{ fontSize: 15, marginTop: 0 }}>Transfer history ({transfers.length})</h2>
        <p className="muted" style={{ fontSize: 13 }}>
          Attendees transfer from their ticket page. You can transfer any ticket from{' '}
          <Link href={ROUTES.attendees}>Attendees</Link>, even with transfers off or after the deadline.
        </p>
        <Table
          cols={[
            { key: 'd', label: 'When', className: 'cell-sm' },
            { key: 'f', label: 'From', className: 'cell-md' },
            { key: 't', label: 'To', className: 'cell-md' },
            { key: 'k', label: 'Ticket', className: 'cell-sm' },
            { key: 'b', label: 'By', className: 'cell-fill' },
          ]}
          rows={transfers.map((t) => [
            t.at ? eventDay(new Date(t.at)) : '',
            <span key="f">
              {t.fromName ?? t.fromEmail}
              <div className="muted" style={{ fontSize: 12 }}>
                <Email address={t.fromEmail} />
              </div>
            </span>,
            <span key="t">
              <Link href={ATTENDEE(t.toRegistrationId)}>{t.toName}</Link>
              <div className="muted" style={{ fontSize: 12 }}>
                <Email address={t.toEmail} />
              </div>
            </span>,
            t.ticketType ?? '',
            <span key="b" style={{ fontSize: 12 }}>
              {t.via === 'attendee' ? 'The attendee' : t.actor}
              {t.override ? (
                <>
                  {' '}
                  <Tag color="orange" small>
                    override
                  </Tag>
                </>
              ) : null}
            </span>,
          ])}
          empty={<NotInputted what="any transfers" compact />}
        />
      </Panel>

      <GapPanel style={{ marginTop: 16 }}>
        <h2 style={{ fontSize: 15, marginTop: 0 }}>Not built here</h2>
        <ul className="muted" style={{ fontSize: 13, lineHeight: 1.7, marginBottom: 0 }}>
          <li>
            <strong>Sales windows and capacity are not edited here.</strong> They belong to the
            ticket type and are edited where the ticket type is. A second editor is a second
            answer to &ldquo;when does the early-bird close&rdquo;.
          </li>
          <li>
            <strong>No attendee-initiated refunds.</strong> Refunds stay with the team, in Stripe.
          </li>
          <li>
            <strong>No event-wide registration switch.</strong> There is a{' '}
            <code>settings</code> collection that could hold one, but nothing on the purchase path
            reads it, and a switch that does not switch anything is worse than none.
          </li>
        </ul>
      </GapPanel>
    </>
  );
}
