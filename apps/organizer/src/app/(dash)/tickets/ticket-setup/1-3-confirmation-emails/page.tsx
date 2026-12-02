import Link from 'next/link';
import { senderIdentity } from '@kgc/scripts/src/lib/email';
import { currentAccess, requireOrganizer } from '@/lib/auth';
import { recentEmails } from '@/lib/commerce';
import { previewConfirmation, readConfirmationNote, type ConfirmationNoteView } from '@/lib/confirmation-note';
import { recordError } from '@/lib/errors';
import { ROUTES } from '@/lib/nav';
import { stampOfInstant } from '@/lib/time';
import { EmailFrame } from '../../../tools/email-log/email-frame';
import { Banner, GapPanel, NotInputted, PageHeader, Panel, StatTiles, Table, Tag } from '../../../ui';
import { NoteForm } from './note-form';

export const dynamic = 'force-dynamic';

/**
 * Tickets › Ticket Setup › 1.3 Confirmation Emails.
 *
 * Confirmation email is one of the few things on the Tickets tab that is fully
 * real: three transactional templates that send through Resend and write a row
 * to `emailLog` per recipient, so "I never got my confirmation" has an answer.
 *
 * ── Why there is no editor, and why that is a deliberate line ───────────────
 *
 * The templates are TypeScript functions in `scripts/src/lib/email.ts`, shared
 * by `apps/web` and this dashboard because neither can import the other. They
 * are code because the confirmation is not a newsletter: it carries the claim
 * code that turns a purchase into an account and the capability-token order
 * link, and a WYSIWYG editor over a message containing a credential is a way to
 * accidentally delete the credential. Editing copy therefore means editing the
 * file and deploying.
 *
 * That is a real limitation, not a virtue, and it is stated as one below.
 *
 * ── The one editable part (T474) ────────────────────────────────────────────
 *
 * Organizers can add a message and a button to the ticket confirmation, in
 * its own block under the order details, and switch it on and off. The rest
 * of the email (order details, price, the ticket link, the footer) stays
 * code. The rules and rendering are in `@kgc/scripts/src/lib/confirmation-note.ts`.
 */
/** The mail service answers in JSON. Show its message, not the envelope. */
function errorText(raw: string): string {
  const at = raw.indexOf('{');
  if (at < 0) return raw;
  try {
    const body = JSON.parse(raw.slice(at)) as { message?: unknown };
    return typeof body.message === 'string' ? body.message : raw;
  } catch {
    return raw;
  }
}

export default async function ConfirmationEmailsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireOrganizer();
  const access = await currentAccess();
  const sp = await searchParams;
  const part = sp.part === 'text' ? 'text' : 'html';
  const emails = await recentEmails(200);
  let note: ConfirmationNoteView | null = null;
  try {
    note = await readConfirmationNote();
  } catch (err) {
    recordError('confirmation-note.read', err);
  }

  const transactional = emails.filter((e) => e.template !== 'bulk-message');
  const failed = transactional.filter((e) => e.status === 'failed');
  const skipped = transactional.filter((e) => e.status === 'skipped');

  return (
    <>
      <PageHeader
        title="1.3 Confirmation Emails"
        info={
          <>
            <strong>Three emails, sent for you</strong>
            <p>
              Buyers get an email when they pay, when an invoice is raised and when a refund is
              issued. You can add a message and a button to the ticket confirmation below. The
              rest of the wording is fixed.
            </p>
          </>
        }
        tags={
          failed.length > 0 ? (
            <Tag color="red" fill="solid">
              {failed.length} failed
            </Tag>
          ) : (
            <Tag color="green" fill="outline">Sending</Tag>
          )
        }
        links={[
          <Link key="t" href={ROUTES.transactionHistory}>
            Transaction History
          </Link>,
          <Link key="o" href={ROUTES.attendeeOrders}>
            Attendee Orders
          </Link>,
        ]}
      />

      {failed.length > 0 && (
        <Banner kind="danger">
          <strong>
            {failed.length} {failed.length === 1 ? 'confirmation' : 'confirmations'} did not reach
            the buyer.
          </strong>{' '}
          Each failed row below gives the reason. These buyers have paid and have no claim code, so
          they cannot create their account yet.
        </Banner>
      )}

      <StatTiles
        tiles={[
          { label: 'Sent', value: transactional.filter((e) => e.status === 'sent').length, sub: 'of the last 200' },
          { label: 'Failed', value: failed.length, sub: 'rejected by the mail service' },
          { label: 'Skipped', value: skipped.length, sub: 'email sending is not set up' },
        ]}
      />

      <NotePanel note={note} testTo={access?.email.includes('@') ? access.email : ''} part={part} />

      <Panel style={{ marginTop: 16 }}>
        <h2 style={{ fontSize: 15, marginTop: 0 }}>The three emails</h2>
        <Table
          stackSm
          cols={[
            { key: 't', label: 'Email', className: 'cell-md' },
            { key: 'w', label: 'Sent when', className: 'cell-sm' },
            { key: 'c', label: 'Contents', className: 'cell-fill' },
          ]}
          rows={[
            [
              <span key="t">Purchase confirmation</span>,
              'Card payment clears',
              'Ticket type, amount, the claim code for the app account and a link to the order page.',
            ],
            [
              <span key="t">Invoice raised</span>,
              'Group invoice is finalised',
              'Company, seat count, total, due date and a link to pay the invoice. Tickets are issued once it is paid.',
            ],
            [
              <span key="t">Refund confirmation</span>,
              'A refund is issued',
              'Amount returned. A partial refund leaves the ticket valid.',
            ],
          ]}
        />
      </Panel>

      <Panel style={{ marginTop: 16 }}>
        <h2 style={{ fontSize: 15, marginTop: 0 }}>Recent sends</h2>
        <Table
          stackSm
          cols={[
            { key: 'to', label: 'To', className: 'cell-md' },
            { key: 'tp', label: 'Email', className: 'cell-sm' },
            { key: 's', label: 'Status', className: 'cell-sm' },
            { key: 'sub', label: 'Subject', className: 'cell-fill' },
          ]}
          rows={transactional.slice(0, 15).map((e) => [
            e.to,
            <span key="tp" className="muted" style={{ fontSize: 12 }}>
              {e.template.replace(/-/g, ' ')}
            </span>,
            <Tag key="s" color={e.status === 'sent' ? 'green' : e.status === 'failed' ? 'red' : 'grey'}>
              {e.status}
            </Tag>,
            <span key="sub">
              {e.subject}
              {e.error ? <div className="muted" style={{ fontSize: 12 }}>{errorText(e.error)}</div> : null}
              {e.reason ? (
                <div className="muted" style={{ fontSize: 12 }}>
                  {/API_KEY/.test(e.reason) ? 'Email sending is not set up.' : e.reason}
                </div>
              ) : null}
            </span>,
          ])}
          empty={<NotInputted what="confirmation emails" compact />}
        />
        <p className="muted" style={{ fontSize: 12, marginTop: 10, marginBottom: 0 }}>
          The full log, including bulk messages, is on{' '}
          <Link href={ROUTES.transactionHistory}>Transaction History</Link>.
        </p>
      </Panel>

      <GapPanel style={{ marginTop: 16 }}>
        <h2 style={{ fontSize: 15, marginTop: 0 }}>Not built here</h2>
        <ul className="muted" style={{ fontSize: 13, lineHeight: 1.7, marginBottom: 0 }}>
          <li>
            <strong>No template editor.</strong> Only the message and button on the ticket
            confirmation can be changed here, with a preview and a test send. The rest of each
            email is code.
          </li>
          <li>
            <strong>No per-ticket-type confirmation.</strong> Whova sends different copy per tier —
            joining instructions for virtual, venue directions for in person. Ours sends one message
            and names the tier inside it.
          </li>
          <li>
            <strong>No attachments and no calendar file.</strong> No PDF ticket, no{' '}
            <code>.ics</code>. The badge is a QR generated in the app rather than a file mailed out,
            which is the deliberate design — see the badge notes in <code>AGENTS.md</code>.
          </li>
          <li>
            <strong>No resend button.</strong> Failures are visible above and recovering from one
            means running the send again from the server, not clicking here.
          </li>
        </ul>
      </GapPanel>
    </>
  );
}

/**
 * The organizer's message and button (T474): the form, then the whole ticket
 * confirmation as it looks with what is saved, on sample order details.
 */
function NotePanel({ note, testTo, part }: { note: ConfirmationNoteView | null; testTo: string; part: 'html' | 'text' }) {
  if (!note) {
    return (
      <Panel>
        <h2 style={{ fontSize: 15, marginTop: 0 }}>Message and button</h2>
        <Banner kind="danger">The message settings could not be read just now. Reload the page to try again.</Banner>
      </Panel>
    );
  }
  const preview = previewConfirmation(note);
  const sender = senderIdentity();
  const hasContent = Boolean(note.message || note.buttonLabel);
  return (
    <Panel>
      <h2 style={{ fontSize: 15, marginTop: 0 }}>
        Ticket confirmation: message and button{' '}
        <Tag color={note.enabled ? 'green' : 'grey'} small>
          {note.enabled ? 'On' : 'Off'}
        </Tag>
      </h2>
      <p className="body-2" style={{ marginTop: 0 }}>
        Shown in its own box under the order details, in every ticket confirmation sent while it is
        on. Order details, the price and the ticket link stay as they are.
        {note.updatedAtMs
          ? ` Last saved ${stampOfInstant(new Date(note.updatedAtMs).toISOString())}${note.updatedBy ? ` by ${note.updatedBy}` : ''}.`
          : ''}
      </p>
      <NoteForm
        testTo={testTo}
        values={{ enabled: note.enabled, message: note.message, buttonLabel: note.buttonLabel, buttonUrl: note.buttonUrl }}
      />

      <h3 id="preview" style={{ fontSize: 14, margin: '22px 0 4px' }}>Preview</h3>
      <p className="muted" style={{ fontSize: 12, margin: '0 0 10px' }}>
        {hasContent
          ? note.enabled
            ? 'What is saved, on sample order details. Save to update it.'
            : 'What is saved, on sample order details. It is off, so buyers do not see the box yet. Save to update it.'
          : 'Nothing is saved yet, so this is the email as it goes out today.'}
      </p>
      <EmailFrame
        from={sender.from}
        to="sample@example.com"
        subject={preview.subject}
        when="Preview"
        html={preview.html}
        text={preview.text}
        part={part}
        partHref={(p) => (p === 'text' ? '?part=text#preview' : '?part=html#preview')}
      />
    </Panel>
  );
}
