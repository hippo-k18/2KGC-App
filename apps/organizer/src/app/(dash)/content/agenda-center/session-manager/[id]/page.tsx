import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireOrganizer } from '@/lib/auth';
import { getSession, listRooms, listSpeakerOptions, listSponsors, listTrackOptions } from '@/lib/data';
import { findConflicts } from '@/lib/conflicts';
import { ROUTES } from '@/lib/nav';
import { stampOfInstant } from '@/lib/time';
import { listTicketTypes } from '@/lib/commerce';
import { getSessionWatch, watchPromiseTicketNames } from '@/lib/streaming';
import { Banner, PageHeader, Panel, StatusTag, Tag } from '../../../../ui';
import { SessionForm } from '../session-form';
import { RecordingForm, StreamForm } from '../watch-form';
import { conflictsForSession } from '../session-core';
import { SessionSponsorPicker } from '../sponsor-picker';
import { ChatSwitch } from '../../../../tools/moderator-tools/session-chats/chat-switch';
import { AutoApproveSwitch } from '../../session-qanda-manager/auto-approve-switch';
import { chatEnabledFor, qaAutoApproveFor } from '@kgc/shared';

export const dynamic = 'force-dynamic';

export default async function SessionEditPage({ params }: { params: Promise<{ id: string }> }) {
  await requireOrganizer();

  const { id } = await params;
  const [session, rooms, tracks, speakers, watch, ticketTypes, promised, report, sponsors] = await Promise.all([
    getSession(id),
    listRooms(),
    listTrackOptions(),
    listSpeakerOptions(),
    getSessionWatch(id),
    listTicketTypes(),
    watchPromiseTicketNames(),
    /**
     * The programme-wide conflict pass, narrowed to this session.
     *
     * Deliberately `findConflicts()` rather than anything written here: the
     * overlap arithmetic lives in exactly one place (`conflicts-core.ts`, pure
     * and tested) and a second opinion about what counts as a clash is how the
     * Conflict Check screen and this page start disagreeing about the same two
     * sessions. Running it on the *page* rather than inside the save action is
     * what makes it useful — a clash caused by editing some *other* session shows
     * up here too, and `revalidatePath` refreshes it the moment a save lands.
     */
    findConflicts(),
    listSponsors(),
  ]);
  if (!session) notFound();

  const mine = conflictsForSession(report.conflicts, session.id);
  /**
   * Names, not ids. `RegistrationDoc.ticketType` carries the name and
   * `firestore.rules` compares the two strings directly, so the restriction has
   * to be expressed in names — the same convention the documents feature and
   * session eligibility already use.
   */
  const AUDIENCE_ORDER: Record<string, number> = { attendee: 0, sponsor: 1, exhibitor: 2 };
  /*
    Grouped by who buys them, then by the order they sell in. Eleven tick boxes
    in no order, with sponsor and exhibitor tiers scattered among the attendee
    ones, is a list an organizer has to read twice to answer "have I included
    everybody who bought a seat".
  */
  const ticketTypeNames = [...ticketTypes]
    .sort(
      (a, b) =>
        (AUDIENCE_ORDER[a.audience] ?? 9) - (AUDIENCE_ORDER[b.audience] ?? 9) ||
        a.sortOrder - b.sortOrder ||
        a.name.localeCompare(b.name),
    )
    .map((t) => t.name);

  return (
    <>
      <PageHeader
        title="Edit Session"
        tags={<StatusTag status={session.status} />}
        actions={
          <Link href={ROUTES.sessionManager} className="whova-btn-main secondary">
            Back to list
          </Link>
        }
        links={[
          <Link key="sm" href={ROUTES.sessionManager}>
            Session Manager
          </Link>,
          <Link key="cc" href={ROUTES.conflictCheck}>
            Conflict Check
          </Link>,
          <span key="u" className="muted">
            last saved{' '}
            {session.updatedAt
              ? stampOfInstant(session.updatedAt.toDate().toISOString())
              : 'never'}
          </span>,
        ]}
      />

      {mine.length ? (
        <Panel>
          <Banner kind={mine.some((c) => c.severity === 'error') ? 'danger' : 'warning'}>
            <strong>
              {mine.length} conflict{mine.length === 1 ? '' : 's'} involve this session.
            </strong>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
              {mine.map((c, i) => (
                <li key={i}>{c.summary}</li>
              ))}
            </ul>
          </Banner>
        </Panel>
      ) : null}

      <Panel>
        <SessionForm key={`SessionForm:${session.id}`}
          rooms={rooms}
          tracks={tracks}
          speakers={speakers}
          values={{
            id: session.id,
            title: session.title,
            description: session.description ?? '',
            roomId: session.roomId ?? '',
            startsAtLocal: session.startsAtLocal,
            endsAtLocal: session.endsAtLocal,
            status: session.status,
            format: session.format,
            skillLevel: session.skillLevel ?? '',
            capacity: session.capacity === undefined ? '' : String(session.capacity),
            speakerIds: session.speakerIds ?? [],
            trackIds: session.trackIds ?? [],
            timeZone: session.timeZone,
            version: session.updatedAt ? session.updatedAt.toMillis() : 0,
          }}
        />
      </Panel>

      <Panel>
        <h2 className="section-header">Sponsor</h2>
        <SessionSponsorPicker key={`SessionSponsorPicker:${session.id}`}
          sessionId={session.id}
          current={session.sponsorId}
          sponsors={sponsors.filter((s) => !s.hidden).map((s) => ({ id: s.id, name: s.name }))}
        />
      </Panel>

      {/*
        Streaming sits on this page rather than on a screen of its own because
        a stream belongs to a session the way a room does — the organizer who
        knows the link is the one editing the talk. The overview of every
        session's state is where `nav.ts` already files it, under Virtual &
        Hybrid > Online Session Manager > Streaming Setup.
      */}
      <Panel>
        <h2 className="section-header">Stream</h2>
        <p className="body-2">
          Where people watch this session while it is happening. Leave it empty if the session is
          only in the room.
        </p>
        <StreamForm key={`StreamForm:${session.id}`}
          sessionId={session.id}
          existing={watch.stream}
          ticketTypeNames={ticketTypeNames}
          promisedNames={promised.stream}
        />
      </Panel>

      <Panel>
        <h2 className="section-header">Recording</h2>
        <p className="body-2">
          The video after the session. A session can have a stream, a recording, both or neither.
        </p>
        <RecordingForm key={`RecordingForm:${session.id}`}
          sessionId={session.id}
          sessionTitle={session.title}
          existing={watch.recording}
          ticketTypeNames={ticketTypeNames}
          promisedNames={promised.recording}
        />
      </Panel>

      {/* T555: the live chat beside the session and its stream. Same audience as the stream. */}
      <Panel>
        <div style={{ alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <h2 className="section-header" style={{ margin: 0 }}>
            Session chat
          </h2>
          <Tag color={chatEnabledFor(session) ? 'green' : 'grey'} small>
            {chatEnabledFor(session) ? 'On' : 'Off'}
          </Tag>
          <span style={{ flex: 1 }} />
          <ChatSwitch sessionId={session.id} on={chatEnabledFor(session)} />
        </div>
        <p className="body-2" style={{ marginBottom: 0 }}>
          People who can watch this session can chat beside it in the app.{' '}
          <Link href={`${ROUTES.sessionChats}?session=${session.id}`}>Moderate this chat</Link>
        </p>
      </Panel>

      {/* T597: questions go straight onto the board, no moderator step. */}
      <Panel>
        <div style={{ alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <h2 className="section-header" style={{ margin: 0 }}>
            Approve questions automatically
          </h2>
          <Tag color={qaAutoApproveFor(session) ? 'green' : 'grey'} small>
            {qaAutoApproveFor(session) ? 'On' : 'Off'}
          </Tag>
          <span style={{ flex: 1 }} />
          <AutoApproveSwitch sessionId={session.id} on={qaAutoApproveFor(session)} />
        </div>
        <p className="body-2" style={{ marginBottom: 0 }}>
          When this is on, new questions appear in the app right away. Moderators can still hide
          them.{' '}
          <Link href={`${ROUTES.qaManager}?session=${session.id}`}>Moderate this session&apos;s questions</Link>
        </p>
      </Panel>

      <Panel>
        <h2 className="section-header">On save</h2>
        <p className="body-2">
          Times are in <code>{session.timeZone}</code>. Saving updates the agenda and each
          speaker&apos;s page in the app. <Link href={ROUTES.report}>Report</Link> shows the
          history of changes.
        </p>
        <p className="body-2">
          Q&amp;A and polls for this session are toggled on{' '}
          <Link href={ROUTES.qaManager}>Session Q&amp;A Manager</Link>.
        </p>
      </Panel>
    </>
  );
}
