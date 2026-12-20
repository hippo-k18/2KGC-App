import Link from 'next/link';
import { APP_DISTRIBUTION } from '@kgc/shared';
import { requireOrganizer } from '@/lib/auth';
import { eventAnalytics } from '@/lib/exports';
import { ROUTES } from '@/lib/nav';
import { GapPanel, PageHeader, Panel, ProgressBar, StatTiles } from '../../../ui';
import { NOT_IN_STORES_YET } from '../adoption-context';
import { Snippet } from '../snippet';

export const dynamic = 'force-dynamic';

/**
 * Tools › App Adoption › App Adoption Email.
 *
 * Whova generates a templated email nagging attendees onto the app. Ours is the
 * same idea with the numbers filled in from real data, and one important
 * difference: it does not send.
 *
 * ── Why the copy, not the send button ───────────────────────────────────────
 *
 * `tickets/ticket-marketing/email-campaign` is Whova's attendee bulk-mail tool
 * and is deliberately unbuilt — a thousand attendees is a different problem
 * from forty-five speakers, needing batching, an unsubscribe register and
 * bounce handling, and getting it wrong is how a conference gets its sending
 * domain blocked. Message Speakers exists because forty-five is safe.
 *
 * So this hands over text to paste into whatever the organizer already mails
 * from. That is genuinely most of the value: the hard part of an adoption email
 * is knowing what to say and to whom, not the sending.
 */
export default async function AppAdoptionEmailPage() {
  await requireOrganizer();
  const a = await eventAnalytics();
  const missing = a.ticketHolders - a.ticketHoldersSignedIn;

  const subject = 'Before KGC 2027: get the app';

  const body = `Hi there,

KGC 2027 is close. Your ticket is in the conference app.

It gives you:
  - your badge QR code, scanned at the door
  - the full agenda and your own schedule
  - the attendee list and messages
  - session Q&A

${APP_DISTRIBUTION}

To sign in, enter the email address your ticket is under and we email you a six-digit code. You can also sign in with Google, or with Apple on an iPhone, if that account uses the same address. There is no password.

Then choose KGC 2027. Your badge is under Me, Show my badge.

If your badge is not there, you may have signed in with a different address. Sign out and use the one your ticket confirmation was sent to.

See you at Jay Conference Bryant Park,
The KGC team`;

  return (
    <>
      <PageHeader
        title="App Adoption Email"
        info={
          <>
            <strong>Do not send this yet</strong>
            <p>
              {NOT_IN_STORES_YET} The email tells people to download it there, so hold it until both
              listings are public.
            </p>
            <strong>This does not send</strong>
            <p>
              Copy the subject and body into your own mail tool. Analytics &amp; Exports has the
              list of people who have not signed in. If Code Access Control requires an event code,
              add the code to the body, because the app asks for it after the first sign-in.
            </p>
          </>
        }
        links={[
          <Link key="x" href={ROUTES.analyticsExports}>
            Analytics &amp; Exports
          </Link>,
          <Link key="a" href={ROUTES.attendees}>
            Attendees
          </Link>,
        ]}
      />

      <StatTiles
        tiles={[
          { label: 'App adoption', value: `${a.adoptionPct}%`, sub: `${a.ticketHoldersSignedIn} of ${a.ticketHolders}` },
          { label: 'Have not installed', value: missing, sub: 'send this email to them' },
          { label: 'Ticket holders', value: a.ticketHolders, sub: 'total' },
        ]}
      />

      <Panel>
        <ProgressBar pct={a.adoptionPct} />
        <p className="muted" style={{ fontSize: 12, marginTop: 8, marginBottom: 0 }}>
          {missing} ticket holders have not signed in to the app. Without it they are checked in by
          hand at the desk.
        </p>
      </Panel>

      <Panel style={{ marginTop: 16 }}>
        <Snippet title="Subject" text={subject} />
        <Snippet title="Body" text={body} />
      </Panel>

      <GapPanel style={{ marginTop: 16 }}>
        <h2 style={{ fontSize: 15, marginTop: 0 }}>Not built here</h2>
        <ul className="muted" style={{ fontSize: 13, lineHeight: 1.7, marginBottom: 0 }}>
          <li>
            <strong>Sending it, and sending only to the {missing} who need it.</strong> The segment
            exists — Attendees &rsaquo; Segments lists exactly those people, and Analytics &amp;
            Exports will give you them as a CSV.
          </li>
          <li>
            <strong>Open and click tracking.</strong> Adoption is measured here from who has a
            profile, which is the outcome rather than the proxy — and is the better number anyway.
          </li>
        </ul>
      </GapPanel>
    </>
  );
}
