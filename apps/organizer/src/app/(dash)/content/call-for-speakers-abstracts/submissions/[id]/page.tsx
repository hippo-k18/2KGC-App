import Link from 'next/link';
import { notFound } from 'next/navigation';
import { TIME_ZONE } from '@kgc/shared';
import { fieldsAtVersion, type FormFieldDef } from '@kgc/scripts/src/lib/question-forms';
import { requireCfpAccess } from '@/lib/auth';
import { canMoveTrack, canOpen, inCfpScope } from '@/lib/team-core';
import { MoveTrackForm } from '../move-track';
import { getCall } from '@/lib/calls';
import { listTrackOptions } from '@/lib/data';
import {
  getSubmission,
  listReviews,
  submissionLink,
  submissionLinksAvailable,
} from '@/lib/submissions';
import { listReviewers } from '@/lib/reviewers';
import { ROUTES } from '@/lib/nav';
import { Banner, NotInputted, PageHeader, Panel, Table, Tag } from '../../../../ui';
import { ConfirmButton } from '../../../../form';
import { CFA_BASE } from '../../routes';
import { DecisionPanel } from '../decision-panel';
import { liftExclusionAction, undoDecisionAction } from '../actions';
import { ExcludeReviewerForm } from '../exclude-form';
import { AssignHereForm, UnassignButton } from '../assign-here';
import { getCfpCall, getCfpDetail, listContactMessages, type CfpDetail, type ContactMessage } from '@/lib/cfp';
import { ContactAuthor } from '../../cfp-dialogs';
import { cfpStatus, formatDay, dateIn, leftThisPass, sessionTypeLine, trackLabel, typeLabel } from '@kgc/scripts/src/lib/cfp-core';
import { cfpStatusReplyText } from '@kgc/scripts/src/lib/email';
import { CfpStatusTag } from '../../cfp-ui';
import { CopyBlock } from '../../rolling-review/forms';

export const dynamic = 'force-dynamic';

/**
 * One submission, with its answers, its reviews and the decision.
 *
 * ── The answers are rendered against the version they were given under ─────
 *
 * A call that runs for months has its form edited. `CFA-PLAN.md` §1.2 versions
 * the form rather than freezing it, so a submission from August may have been
 * answered against questions that have since been reworded — and rendering
 * today's prompts over yesterday's answers would quietly misattribute them.
 * `fieldsAtVersion` returns the definition as it stood, falling back to the
 * current one with a caveat if the archive has lost it.
 *
 * ── There is no editing here ───────────────────────────────────────────────
 *
 * An organizer can decide on a submission and cannot rewrite it. The abstract
 * belongs to its author, they can still edit it themselves while the call is
 * open, and a dashboard that could silently change the text under a review is a
 * dashboard where a review means nothing.
 */
export default async function SubmissionDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ undo?: string }>;
}) {
  const { access, scope } = await requireCfpAccess();
  const open = (path: string) => canOpen(access.roles, path);
  const { id } = await params;
  const { undo } = await searchParams;

  const submission = await getSubmission(id);
  // Another track's submission is not found, the same as one that does not
  // exist, so its id tells a track owner nothing (T444).
  if (!submission || !inCfpScope(scope, submission)) notFound();

  const [call, reviews, tracks, committee, cfpCall, cfp, messages] = await Promise.all([
    getCall(submission.callId),
    listReviews(id),
    listTrackOptions(),
    listReviewers(),
    getCfpCall(submission.callId),
    getCfpDetail(id),
    listContactMessages(id),
  ]);
  const rolling = Boolean(cfpCall?.enabled);

  const reviewerName = new Map(committee.map((r) => [r.id, r.name]));
  const rubric = call?.rubric ?? [];
  const off = new Set(reviews.filter((r) => r.conflict || r.status === 'declined').map((r) => r.reviewerId));
  // Reviewers who could be given this one here (T446): on the committee, and
  // neither holding it nor kept off it already.
  const assignable = committee
    .filter((r) => r.status === 'accepted' && !reviews.some((v) => v.reviewerId === r.id))
    .map((r) => ({ id: r.id, name: r.name, assignedCount: r.assignedCount, maxAssignments: r.maxAssignments }));
  const excludable = committee
    .filter((r) => r.status !== 'removed' && !off.has(r.id))
    .map((r) => ({ id: r.id, name: r.name, holds: reviews.some((v) => v.reviewerId === r.id) }));

  const trackName = trackLabel(submission, (id) => tracks.find((t) => t.id === id)?.name ?? id);

  /*
   * `priorVersions` holds `CallFormFieldDef[]`, which is `FormFieldDef` minus
   * `ticketTypeIds` — a call has no ticket tiers. The cast widens rather than
   * narrows, so nothing is asserted that is not already true.
   */
  const fields: FormFieldDef[] = call
    ? fieldsAtVersion(
        { version: call.formVersion, fields: call.form },
        call.priorVersions.map((v) => ({ version: v.version, fields: v.fields, retiredAt: new Date(0) })),
        submission.formVersion,
      )
    : [];

  const staleForm = call ? submission.formVersion !== call.formVersion : false;
  const linkable = submissionLinksAvailable();

  return (
    <>
      <PageHeader
        title={submission.title || 'Untitled submission'}
        tags={<Tag color={tagColour(submission.status)}>{submission.status}</Tag>}
        links={[
          <Link key="l" href={`${CFA_BASE}/submissions?call=${submission.callId}`}>
            All submissions
          </Link>,
          ...(open(CFA_BASE.slice(1))
            ? [
                <Link key="c" href={CFA_BASE}>
                  Call setup
                </Link>,
              ]
            : []),
          ...(submission.sessionId && open(ROUTES.sessionManager)
            ? [
                <Link key="s" href={`${ROUTES.sessionManager}/${submission.sessionId}`}>
                  Its session
                </Link>,
              ]
            : []),
        ]}
      />

      {undo === 'ok' && (
        <Banner kind="success">
          <strong>Decision removed.</strong> This is back under review. If the author was already
          emailed, that message stands. Nothing here can recall it, so tell them.
        </Banner>
      )}
      {undo && undo !== 'ok' && (
        <Banner kind="danger">
          <strong>That decision was not removed.</strong> {undo}
        </Banner>
      )}

      {submission.status === 'accepted' && !submission.sessionId && (
        /*
         * Operational: acceptance does not put anything on the agenda, and the
         * organizer has to do it. Whova's marketing claims otherwise and its own
         * help centre corrects it — see `promoteSubmission`.
         */
        <Banner kind="warning">
          <strong>Accepted, and not on the agenda.</strong> It still needs a day, a time and a room.
          Put it on the
          agenda from{' '}
          {open(ROUTES.sessionManager) ? (
            <Link href={`${ROUTES.sessionManager}/from-accepted`}>
              Session Manager → From accepted submissions
            </Link>
          ) : (
            'Session Manager → From accepted submissions'
          )}
          .
        </Banner>
      )}

      <Panel>
        <h2 className="section-header" style={{ marginTop: 0 }}>
          Session Description
        </h2>
        {submission.abstract ? (
          submission.abstract
            .split(/\n\s*\n/)
            .map((para) => para.trim())
            .filter(Boolean)
            .map((para, i) => (
              <p className="body-2" key={i} style={{ whiteSpace: 'pre-wrap' }}>
                {para}
              </p>
            ))
        ) : (
          <NotInputted what="session description" compact />
        )}

        <dl className="gap-grid" style={{ marginTop: 18 }}>
          <Row label="Call">{call?.title ?? submission.callId}</Row>
          {/* No Track row when the call does not ask and none was given (T276). */}
          {(trackName || call?.askTrack) && (
            <Row label="Track">
              {trackName ?? <span className="muted">none chosen</span>}
              {/* The program chair and owners move a submission between tracks (T444). */}
              {canMoveTrack(access.roles) && call && call.askTrack && (
                <MoveTrackForm key={`MoveTrackForm:track:${submission.id}`}
                  submissionId={submission.id}
                  current={submission.trackId}
                  tracks={(call.askTrack && call.trackIds.length ? call.trackIds : tracks.map((t) => t.id)).map((tid) => ({
                    id: tid,
                    name: tracks.find((t) => t.id === tid)?.name ?? tid,
                  }))}
                />
              )}
            </Row>
          )}
          <Row label="Session Type & Format">
            {submission.sessionType ? typeLabel(submission.sessionType) : <span className="muted">none chosen</span>}
            {/* On a call with no tracks the session type is the track, and the
                program chair moves it between types (T446). */}
            {canMoveTrack(access.roles) && call && !call.askTrack && (
              <MoveTrackForm key={`MoveTrackForm:type:${submission.id}`}
                submissionId={submission.id}
                current={submission.sessionType}
                field="sessionType"
                tracks={call.sessionTypes.map((t) => ({ id: t, name: typeLabel(t) }))}
              />
            )}
          </Row>
          {submission.durationMinutes ? <Row label="Talk length">{submission.durationMinutes} minutes</Row> : null}
          {submission.resourceLink && (
            <Row label="Additional resources">
              <a href={submission.resourceLink} rel="noopener noreferrer nofollow" target="_blank" style={{ wordBreak: 'break-all' }}>
                {submission.resourceLink}
              </a>
            </Row>
          )}
          <Row label="Submitted">
            {submission.submittedAtMs
              ? new Date(submission.submittedAtMs).toLocaleString('en-GB')
              : 'never. This is still a draft'}
          </Row>
          <Row label="Last touched">{new Date(submission.updatedAtMs).toLocaleString('en-GB')}</Row>
          <Row label="Form version">
            v{submission.formVersion}
            {staleForm ? (
              <span className="muted">. The call is now on v{call?.formVersion}</span>
            ) : null}
          </Row>
        </dl>
      </Panel>

      <Panel style={{ marginTop: 16 }}>
        <h2 className="section-header" style={{ marginTop: 0 }}>
          The author
        </h2>
        {submission.author ? (
          <>
            <dl className="gap-grid">
              <Row label="Name">{submission.author.name}</Row>
              <Row label="Email">
                <a href={`mailto:${submission.author.email}`}>{submission.author.email}</a>
              </Row>
              <Row label="Organization">
                {submission.author.affiliation ?? <span className="muted">not given</span>}
              </Row>
              {submission.author.phone && (
                <Row label="Phone">
                  <a href={`tel:${submission.author.phone.replace(/[^0-9+]/g, '')}`}>{submission.author.phone}</a>
                </Row>
              )}
              {submission.author.coAuthors.length > 0 && (
                <Row label="Co-Speakers or Co-Authors">
                  {submission.author.coAuthors
                    .map((c) => (c.affiliation ? `${c.name} (${c.affiliation})` : c.name))
                    .join(', ')}
                </Row>
              )}
              {submission.author.bio && <Row label="Bio">{submission.author.bio}</Row>}
            </dl>
            <div style={{ margin: '12px 0' }}>
              <ContactAuthor key={`ContactAuthor:${submission.id}`} submissionId={submission.id} small />
            </div>
            {linkable && (
              <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>
                Their own link back to this submission. Send it if they have lost theirs. The
                old link keeps working:{' '}
                <code style={{ wordBreak: 'break-all' }}>{submissionLink(submission.id)}</code>
              </p>
            )}
            {!linkable && (
              <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>
                Author links are not set up for this event. Ask your administrator to finish the
                setup.
              </p>
            )}
          </>
        ) : (
          <>
            <NotInputted what="author record" compact />
            <p className="body-2" style={{ marginBottom: 0 }}>
              This submission has no author on file, so there is nobody to email about it.
            </p>
          </>
        )}
      </Panel>

      {messages.length > 0 && <MessagesSent messages={messages} timeZone={cfpCall?.timeZone} />}

      {fields.length > 0 && (
        <Panel style={{ marginTop: 16 }}>
          <h2 className="section-header" style={{ marginTop: 0 }}>
            Answers
          </h2>
          {staleForm && (
            <p className="muted" style={{ fontSize: 12 }}>
              Shown under the questions as they stood at version {submission.formVersion}, which is
              what this author was actually asked. The call has been edited since.
            </p>
          )}
          {/* Wider label column than the default 120px: a question prompt is a
              sentence, and wrapping it to three lines beside a one-word answer
              reads as a rendering fault. */}
          <dl className="gap-grid" style={{ gridTemplateColumns: '240px 1fr' }}>
            {fields
              .filter((f) => f.kind !== 'description')
              .map((f) => (
                <Row key={f.id} label={f.prompt}>
                  {formatAnswer(submission.answers[f.id])}
                </Row>
              ))}
          </dl>
        </Panel>
      )}

      <Panel style={{ marginTop: 16 }}>
        <h2 className="section-header" style={{ marginTop: 0 }}>
          Reviews
        </h2>
        {reviews.length === 0 ? (
          <>
            <NotInputted what="reviews" compact />
            <p className="body-2" style={{ marginBottom: 0 }}>
              Nobody has been assigned this submission.{' '}
              {open(`${CFA_BASE}/reviewers`) ? (
                <>
                  Assign reviewers below, or for the whole call from{' '}
                  <Link href={`${CFA_BASE}/reviewers`}>Reviewers</Link>.
                </>
              ) : (
                'You can assign a reviewer below. You do not have to: the program chair also assigns reviewers.'
              )}
            </p>
          </>
        ) : (
          <>
            {submission.scoreAverage !== undefined && (
              <p className="body-2">
                Mean score <strong>{submission.scoreAverage.toFixed(2)}</strong> of 10, from{' '}
                {submission.reviewsSubmitted} review{submission.reviewsSubmitted === 1 ? '' : 's'}.
                Reviews under a conflict of interest are not counted.
              </p>
            )}
            <Table
              stackSm
              cols={[
                { key: 'r', label: 'Reviewer', className: 'cell-md' },
                { key: 's', label: 'Status', className: 'cell-sm' },
                { key: 'o', label: 'Scores', className: 'cell-md' },
                { key: 'c', label: 'Comments' },
              ]}
              rowKeys={reviews.map((r) => r.reviewerId)}
              rows={reviews.map((r) => {
                const gone = r.conflict || r.status === 'declined';
                return [
                  <span key="r">
                    {reviewerName.get(r.reviewerId) ?? r.reviewerId}
                    {r.assignedBy ? (
                      <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                        assigned {r.assignedBy === 'topic' ? 'by track' : r.assignedBy}
                      </span>
                    ) : null}
                  </span>,
                  <span key="s">
                    <Tag color={gone ? 'red' : r.status === 'submitted' ? 'green' : 'orange'}>
                      {gone ? (r.excludedBy ? 'excluded' : 'conflict') : r.status}
                    </Tag>
                    {gone && r.conflictNote ? (
                      <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                        {r.conflictNote}
                      </span>
                    ) : null}
                    {!gone && r.status === 'assigned' && !r.started ? (
                      <UnassignButton key={`UnassignButton:${r.reviewerId}`} submissionId={submission.id} reviewerId={r.reviewerId} />
                    ) : null}
                    {gone && r.liftable ? (
                      <form action={liftExclusionAction}>
                        <input type="hidden" name="submissionId" value={submission.id} />
                        <input type="hidden" name="reviewerId" value={r.reviewerId} />
                        <button type="submit" className="linkish">
                          Lift exclusion
                        </button>
                      </form>
                    ) : null}
                  </span>,
                  <span key="o">
                    {gone ? (
                      <span className="muted">not counted</span>
                    ) : r.overall !== undefined ? (
                      <>
                        <strong>{r.overall.toFixed(2)}</strong>
                        {r.confidence ? (
                          <span className="muted"> · confidence {r.confidence}/5</span>
                        ) : null}
                        {rubric.map((c) =>
                          r.scores[c.id] !== undefined ? (
                            <span className="muted" key={c.id} style={{ display: 'block', fontSize: 12 }}>
                              {c.label}: {r.scores[c.id]}/{c.max}
                            </span>
                          ) : null,
                        )}
                      </>
                    ) : (
                      <span className="muted">not entered yet</span>
                    )}
                  </span>,
                  <span key="c">
                    {gone ? null : (
                      <>
                        {rubric.map((c) =>
                          r.criterionComments[c.id] ? (
                            <span key={c.id} style={{ display: 'block', marginBottom: 6 }}>
                              <strong>{c.label}.</strong> {r.criterionComments[c.id]}
                            </span>
                          ) : null,
                        )}
                        {r.commentsToCommittee ? (
                          <span style={{ display: 'block', marginBottom: 6 }}>
                            <strong>To the committee.</strong> {r.commentsToCommittee}
                          </span>
                        ) : null}
                        {r.commentsToAuthors ? (
                          <span style={{ display: 'block' }}>
                            <strong>For the author.</strong> {r.commentsToAuthors}
                          </span>
                        ) : null}
                        {!r.commentsToCommittee &&
                        !r.commentsToAuthors &&
                        Object.keys(r.criterionComments).length === 0 ? (
                          <span className="muted">none</span>
                        ) : null}
                      </>
                    )}
                  </span>,
                ];
              })}
            />
          </>
        )}
      </Panel>

      {assignable.length > 0 && (
        <Panel style={{ marginTop: 16 }} id="assign-reviewer">
          <h2 className="section-header" style={{ marginTop: 0 }}>
            Assign a reviewer
          </h2>
          <p className="body-2">
            Give this submission to someone on the review committee. The numbers are how many
            submissions they have and how many they said they would take.
          </p>
          <AssignHereForm key={`AssignHereForm:${submission.id}`} submissionId={submission.id} reviewers={assignable} />
        </Panel>
      )}

      {excludable.length > 0 && (
        <Panel style={{ marginTop: 16 }}>
          <h2 className="section-header" style={{ marginTop: 0 }}>
            Conflict of interest
          </h2>
          <p className="body-2">
            Exclude a reviewer who should not read this submission. They lose access to it, any
            scores they gave stop counting, and assignment skips them. Reviewers can also declare
            a conflict themselves from their review page.
          </p>
          <ExcludeReviewerForm key={`ExcludeReviewerForm:${submission.id}`} submissionId={submission.id} reviewers={excludable} />
        </Panel>
      )}

      {rolling && cfp && cfpCall && (
        <RollingPanel
          detail={cfp}
          status={cfpStatus({ status: submission.status, detailsReceivedAtMs: cfp.details?.receivedAtMs })}
          typeLine={sessionTypeLine(submission.sessionType, cfp.durationMinutes)}
          authorName={submission.author?.name}
          decisionDay={formatDay(cfpCall.cfp.decisionDate)}
          timeZone={cfpCall.timeZone}
          leftThisPass={leftThisPass({ leftAtMs: cfp.reviewLeft?.atMs }, cfpCall.cfp.lastPassAtMs)}
        />
      )}

      <Panel style={{ marginTop: 16 }}>
        <h2 className="section-header" style={{ marginTop: 0 }}>
          Decision
        </h2>

        {submission.decision && (
          <Banner kind={submission.status === 'accepted' ? 'success' : 'info'}>
            <strong>
              {submission.status === 'accepted'
                ? 'Accepted'
                : submission.status === 'waitlisted'
                  ? 'Waitlisted'
                  : 'Rejected'}{' '}
              by{' '}
              {submission.decision.by}
            </strong>{' '}
            on {new Date(submission.decision.atMs).toLocaleString('en-GB')}, round{' '}
            {submission.decision.round}.
          </Banner>
        )}

        {submission.status === 'draft' ? (
          <p className="body-2" style={{ marginBottom: 0 }}>
            This is still a draft. It can be decided once the author submits it.
          </p>
        ) : submission.status === 'withdrawn' ? (
          <p className="body-2" style={{ marginBottom: 0 }}>
            The author withdrew this, so it cannot be decided.
          </p>
        ) : (
          <>
            <DecisionPanel key={`DecisionPanel:${submission.id}`}
              id={submission.id}
              decided={Boolean(submission.decision)}
              rolling={rolling}
              authorEmail={submission.author?.email}
              accepted={
                rolling &&
                (submission.status === 'accepted' ||
                  ((Boolean(cfp?.acceptance?.e2SentAtMs) || cfp?.closeDecision?.version === 'accepted') &&
                    !cfp?.acceptance?.withdrawnAtMs))
              }
              told={Boolean(cfp?.acceptance?.e2SentAtMs) || cfp?.closeDecision?.version === 'accepted'}
            />
            {submission.decision && (
              <div style={{ marginTop: 16 }}>
                <ConfirmButton
                  action={undoDecisionAction}
                  hidden={{ id: submission.id }}
                  label="Undo this decision"
                  confirmLabel="Remove the decision"
                >
                  The submission goes back to <strong>under review</strong> and the decision is
                  deleted. ⚠️ If the author has already been emailed, that message cannot be
                  recalled. Write to them yourself.
                </ConfirmButton>
              </div>
            )}
          </>
        )}
      </Panel>
    </>
  );
}

/**
 * What organizers have written to the author from "Contact the author"
 * (T378), newest first. Replies go to the contact@ inbox, not here.
 */
function MessagesSent({ messages, timeZone }: { messages: ContactMessage[]; timeZone?: string }) {
  const when = (atMs: number) =>
    new Date(atMs).toLocaleString('en-GB', {
      timeZone: timeZone ?? TIME_ZONE,
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  return (
    <Panel style={{ marginTop: 16 }}>
      <h2 className="section-header" style={{ marginTop: 0 }}>
        Messages sent
      </h2>
      <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
        Written from Contact the author. Replies arrive in the contact@ inbox.
      </p>
      <ol style={{ listStyle: 'none', margin: 0, padding: 0 }} data-messages-sent>
        {messages.map((m) => (
          <li key={m.id} style={{ borderTop: '1px solid var(--hairline)', padding: '12px 0' }}>
            <div className="muted" style={{ fontSize: 12 }}>
              {when(m.atMs)} · {m.by} to {m.to}
              {m.broadcast ? ' · to every speaker in the track' : ''}
              {m.reminder ? ' · reminder to finish the draft' : ''}
              {m.outcome !== 'sent' ? (
                <>
                  {' '}
                  <Tag color={m.outcome === 'sending' ? 'orange' : 'red'} small>
                    {m.outcome === 'skipped'
                      ? 'not sent, email is off'
                      : m.outcome === 'sending'
                        ? 'not confirmed as sent'
                        : 'refused, not delivered'}
                  </Tag>
                </>
              ) : null}
            </div>
            <strong style={{ display: 'block', margin: '4px 0' }}>{m.subject}</strong>
            <p className="body-2" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>
              {m.text}
            </p>
          </li>
        ))}
      </ol>
    </Panel>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

function tagColour(status: string): 'green' | 'red' | 'orange' | 'grey' | 'blue' {
  if (status === 'accepted') return 'green';
  if (status === 'waitlisted') return 'blue';
  if (status === 'rejected' || status === 'withdrawn') return 'red';
  if (status === 'draft') return 'grey';
  return 'orange';
}

/**
 * One answer, rendered.
 *
 * An unanswered question is "not answered", never a blank cell: on a form that
 * has been versioned, the difference between "they said nothing" and "they were
 * never asked" is the difference between chasing somebody and not.
 */
function formatAnswer(value: string | string[] | boolean | undefined): React.ReactNode {
  if (value === undefined || value === '') return <span className="muted">not answered</span>;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.length ? value.join(', ') : <span className="muted">not answered</span>;
  return <span style={{ whiteSpace: 'pre-wrap' }}>{value}</span>;
}

/**
 * Where this submission stands in the rolling review (T249): the status the
 * inbox quotes, what has been sent, and what the speaker sent back.
 */
function RollingPanel({
  detail,
  status,
  typeLine,
  authorName,
  decisionDay,
  timeZone,
  leftThisPass: left,
}: {
  leftThisPass?: boolean;
  detail: CfpDetail;
  status: ReturnType<typeof cfpStatus>;
  typeLine: string;
  authorName?: string;
  decisionDay?: string;
  timeZone: string;
}) {
  const day = (msValue?: number) => (msValue ? formatDay(dateIn(msValue, timeZone)) : undefined);
  const a = detail.acceptance;
  return (
    <Panel style={{ marginTop: 16 }}>
      <h2 className="section-header" style={{ marginTop: 0 }}>
        Rolling review <CfpStatusTag status={status} />
      </h2>
      <dl style={{ display: 'grid', gridTemplateColumns: 'minmax(120px, 200px) 1fr', gap: '6px 12px', margin: 0 }}>
        <dt className="muted">Session</dt>
        <dd style={{ margin: 0 }}>{typeLine}</dd>
        {left && detail.reviewLeft && status === 'open' ? (
          <>
            <dt className="muted">Weekly review</dt>
            <dd style={{ margin: 0 }}>
              Left by {detail.reviewLeft.by}
              {detail.reviewLeft.atMs ? ` on ${day(detail.reviewLeft.atMs)}` : ''}. It comes back on the list
              after the next pass.
            </dd>
          </>
        ) : null}
        {a && (
          <>
            <dt className="muted">Acceptance email</dt>
            <dd style={{ margin: 0 }}>
              {a.e2SentAtMs
                ? `Sent ${day(a.e2SentAtMs)}. Details due ${day(a.detailsDueAtMs)}.`
                : a.e2Owed
                  ? 'Did not go. It is retried every hour until it does.'
                  : a.e2HeldForE4
                    ? 'Held: accepted after the close, so it goes with the decision send.'
                    : 'Not sent.'}
              {a.withdrawnAtMs
                ? ` Acceptance withdrawn ${day(a.withdrawnAtMs)}. They do not get the “not accepted” email.`
                : ''}
            </dd>
            <dt className="muted">Nudge</dt>
            <dd style={{ margin: 0 }}>
              {a.nudgedAtMs ? `Sent ${day(a.nudgedAtMs)}.` : 'Not sent. Goes five days after the acceptance if nothing has arrived.'}
            </dd>
          </>
        )}
        {detail.closeDecision && (
          <>
            <dt className="muted">Decision email</dt>
            <dd style={{ margin: 0 }}>
              {detail.closeDecision.version === 'accepted' ? 'Accepted' : 'Not accepted'} version sent{' '}
              {day(detail.closeDecision.sentAtMs)}.
              {detail.closeDecision.reason ? ` Reason: ${detail.closeDecision.reason}` : ''}
            </dd>
          </>
        )}
        {!detail.closeDecision && status === 'rejected' && (
          <>
            <dt className="muted">Not told yet</dt>
            <dd style={{ margin: 0 }}>
              The author is told only when someone presses Send on Dates and emails.
              {detail.declineReason ? ` Their line: ${detail.declineReason}` : ' No reason line yet.'}
            </dd>
          </>
        )}
        {detail.stillOpenSentAtMs && (
          <>
            <dt className="muted">Mid-point note</dt>
            <dd style={{ margin: 0 }}>Sent {day(detail.stillOpenSentAtMs)}.</dd>
          </>
        )}
      </dl>

      {detail.details && (
        <>
          <h3 style={{ fontSize: 14, marginBottom: 6 }}>
            Details from the speaker, received {day(detail.details.receivedAtMs)}
          </h3>
          <dl style={{ margin: 0 }}>
            <dt className="muted">Final title</dt>
            <dd style={{ margin: '0 0 8px' }}>{detail.details.title}</dd>
            <dt className="muted">Session description</dt>
            <dd style={{ margin: '0 0 8px', whiteSpace: 'pre-wrap' }}>{detail.details.description}</dd>
            {detail.details.outline !== undefined && (
              <>
                <dt className="muted">Workshop outline</dt>
                <dd style={{ margin: '0 0 8px', whiteSpace: 'pre-wrap' }}>{detail.details.outline}</dd>
                <dt className="muted">Attendees must install or bring</dt>
                <dd style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{detail.details.install}</dd>
              </>
            )}
          </dl>
        </>
      )}

      {status === 'open' && (
        <>
          <h3 style={{ fontSize: 14, marginBottom: 6 }}>S1, if they ask where it stands</h3>
          <CopyBlock label="S1 reply" text={cfpStatusReplyText({ name: authorName, decisionDay })} />
        </>
      )}
      {status === 'rejected' && !detail.closeDecision && (
        <p className="body-2" style={{ marginTop: 12 }}>
          If they ask before the decision email, reply by hand. S1 says a submission has not been
          turned down, which is not true of this one.
        </p>
      )}
    </Panel>
  );
}
