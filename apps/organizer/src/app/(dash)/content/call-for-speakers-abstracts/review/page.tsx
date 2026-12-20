import Link from 'next/link';
import { requireCfpAccess } from '@/lib/auth';
import { ROUTES } from '@/lib/nav';
import { canOpen, inCfpScope, typesInScope } from '@/lib/team-core';
import { currentCfpCallId, getCfpCall, listCfpSubmissions } from '@/lib/cfp';
import {
  REVIEW_HELP,
  holdE2ForClose,
  reviewCounts,
  reviewQueue,
  reviewScoreLine,
  sessionTypeLine,
} from '@kgc/scripts/src/lib/cfp-core';
import { OVERALL_MAX } from '@kgc/scripts/src/lib/review-core';
import { NotInputted, PageHeader, Panel, StatTiles, Tag } from '../../../ui';
import { CfpSettingsWarning, TypeFilter } from '../cfp-ui';
import { CFA_BASE } from '../routes';
import { FinishPass, RefreshWhenStale, RowDecision } from './row-decision';

export const dynamic = 'force-dynamic';

/**
 * François's weekly pass (T249, Min's plan §4).
 *
 * One list: every submission nobody has decided and nobody has left this
 * pass, what arrived since the last pass first. Per row only what the plan
 * names: name, organisation, track, type, title, abstract, and since T581 the
 * reviewers' mean score and how many reviews are in. Per row three
 * choices, each with its one line (T378), and a way to write to the author.
 * Three counters. Nothing else, so the pass stays short.
 */
export default async function ReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ call?: string; type?: string }>;
}) {
  // A track owner reviews only their own tracks (T444).
  const { access, scope } = await requireCfpAccess();
  // Only owners can open Tools; a reviewer would be bounced home by the link (T280 B#5).
  const showEmailLog = canOpen(access.roles, ROUTES.emailLog);
  const sp = await searchParams;
  const callId = sp.call ?? (await currentCfpCallId());
  const call = callId ? await getCfpCall(callId) : null;

  if (!call) {
    return (
      <>
        <PageHeader title="Weekly review" />
        <Panel>
          <NotInputted what="call for speakers" />
        </Panel>
      </>
    );
  }

  const all = (await listCfpSubmissions(call.id)).filter((r) => inCfpScope(scope, r));
  // Only the types a track owner has (T609); a `?type=` outside them is ignored.
  const types = typesInScope(scope, call.sessionTypes, all);
  const type = sp.type && (types as string[]).includes(sp.type) ? sp.type : undefined;
  const counts = reviewCounts(all);
  const queue = reviewQueue(all, call.cfp.lastPassAtMs).filter(
    ({ row }) => !type || row.sessionType === type,
  );
  const fresh = queue.filter((q) => q.isNew).length;
  const renderedAtMs = Date.now();
  const e2Held = holdE2ForClose(renderedAtMs, call.cfp, call.timeZone);

  return (
    <>
      <PageHeader
        title="Weekly review"
        tags={<Tag color="blue">{call.title}</Tag>}
        links={[
          <Link key="s" href={`${CFA_BASE}/submissions?call=${call.id}`}>
            {scope ? 'Submissions' : 'All submissions'}
          </Link>,
          ...(scope === null
            ? [
                <Link key="r" href={`${CFA_BASE}/rolling-review?call=${call.id}`}>
                  Dates and emails
                </Link>,
              ]
            : []),
          ...(showEmailLog
            ? [
                <Link key="l" href={`${ROUTES.emailLog}?group=cfp`}>
                  Email log
                </Link>,
              ]
            : []),
        ]}
      />

      <RefreshWhenStale renderedAtMs={renderedAtMs} />
      <p className="body-2" style={{ margin: '12px 0', padding: '0 24px' }} data-review-intro>
        {REVIEW_HELP.intro}
      </p>

      {scope === null && <CfpSettingsWarning callId={call.id} cfp={call.cfp} />}

      <StatTiles
        tiles={[
          { label: 'Open', value: counts.open, sub: fresh ? `${fresh} new since your last pass` : 'nothing new' },
          { label: 'Accepted', value: counts.accepted },
          { label: 'Rejected', value: counts.rejected, sub: 'told when you press Send' },
        ]}
      />

      <Panel>
        <TypeFilter base={`${CFA_BASE}/review`} current={type} params={{ call: sp.call }} types={types} />
        {queue.length === 0 ? (
          <p className="body-2" style={{ margin: 0 }}>
            Nothing is waiting for a decision{type ? ` among the ${type}s` : ''}.
          </p>
        ) : (
          <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {queue.map(({ row, isNew }) => (
              <li
                key={row.id}
                style={{ borderTop: '1px solid var(--hairline)', padding: '16px 0' }}
                data-submission={row.id}
              >
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'baseline' }}>
                  {isNew && (
                    <Tag color="blue" fill="solid" small>
                      New
                    </Tag>
                  )}
                  <strong>{row.name ?? 'No author on file'}</strong>
                  <span className="muted">{row.organisation ?? ''}</span>
                </div>
                <div className="muted" style={{ fontSize: 12, margin: '4px 0 8px' }}>
                  {[row.trackName, sessionTypeLine(row.sessionType, row.durationMinutes)].filter(Boolean).join(' · ')}
                </div>
                <h3 style={{ fontSize: 16, margin: '0 0 6px' }}>
                  <Link href={`${CFA_BASE}/submissions/${row.id}`}>{row.title || 'Untitled'}</Link>
                </h3>
                <p className="body-2" style={{ whiteSpace: 'pre-wrap', margin: '0 0 8px' }}>
                  {row.abstract}
                </p>
                {/* The reviewers' scores (T581): the mean, and how many are in. */}
                <p className="body-2" style={{ margin: '0 0 12px' }} data-review-score>
                  {row.scoreAverage !== undefined ? (
                    <strong>{reviewScoreLine(row, OVERALL_MAX)}</strong>
                  ) : (
                    <span className="muted">{reviewScoreLine(row, OVERALL_MAX)}</span>
                  )}{' '}
                  {row.reviewsAssigned > 0 && (
                    <Link href={`${CFA_BASE}/submissions/${row.id}`}>See the reviews</Link>
                  )}
                </p>
                <RowDecision key={`RowDecision:${row.id}`} submissionId={row.id} e2Held={e2Held} />
              </li>
            ))}
          </ol>
        )}
      </Panel>

      {/* Ending the pass is for the whole call, so it is the program chair's (T444). */}
      {scope === null && (
        <Panel>
          <FinishPass key={`FinishPass:${call.id}`} callId={call.id} />
        </Panel>
      )}
    </>
  );
}
