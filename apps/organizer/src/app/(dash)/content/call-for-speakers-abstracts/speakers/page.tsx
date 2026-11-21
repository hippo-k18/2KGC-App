import Link from 'next/link';
import { TIME_ZONE } from '@kgc/shared';
import { requireCfpAccess } from '@/lib/auth';
import { listCalls } from '@/lib/calls';
import { listTrackOptions } from '@/lib/data';
import { currentCfpCallId, listCfpSubmissions, listContactMessages } from '@/lib/cfp';
import { inCfpScope } from '@/lib/team-core';
import { dateIn, formatDay } from '@kgc/scripts/src/lib/cfp-core';
import { Banner, Email, NotInputted, PageHeader, Panel, Table, Tag } from '../../../ui';
import { ContactAuthor } from '../cfp-dialogs';
import { CFA_BASE } from '../routes';

export const dynamic = 'force-dynamic';

/**
 * Content › Call For Speakers/Abstracts › Speakers (T444).
 *
 * The people whose talks were accepted, by track, and a way to write to each.
 * Asked for with the track owner role: a track owner "can see speakers for
 * their track and manage communications with them". So this is the accepted
 * submissions of the person's tracks, with the author's details, whether they
 * have sent their talk details, and the same "Contact the author" dialog as
 * the submission page, which keeps a copy of every message on the submission.
 *
 * Owners and the program chair see every track here. Speaker Manager, the
 * agenda's list of every speaker, stays closed to a track owner: it holds
 * speakers from every track and from outside the call.
 */
export default async function CfpSpeakersPage({
  searchParams,
}: {
  searchParams: Promise<{ call?: string; track?: string }>;
}) {
  const { scope } = await requireCfpAccess();
  const sp = await searchParams;
  const calls = await listCalls();
  const callId =
    sp.call && calls.some((c) => c.id === sp.call) ? sp.call : ((await currentCfpCallId()) ?? calls[0]?.id);

  if (!callId) {
    return (
      <>
        <PageHeader title="Speakers" />
        <Panel>
          <NotInputted what="call for speakers" />
        </Panel>
      </>
    );
  }

  const [rows, tracks] = await Promise.all([listCfpSubmissions(callId), listTrackOptions()]);
  const trackName = new Map(tracks.map((t) => [t.id, t.name]));
  const mine = rows.filter((r) => inCfpScope(scope, r.trackId));
  const accepted = mine.filter((r) => r.status === 'accepted' && !r.acceptance?.withdrawnAtMs);
  const shownTracks = [...new Set(accepted.map((r) => r.trackId ?? ''))];
  const track = sp.track && shownTracks.includes(sp.track) ? sp.track : undefined;
  const listed = accepted
    .filter((r) => !track || r.trackId === track)
    .sort((a, b) => (a.trackName ?? '').localeCompare(b.trackName ?? '') || (a.name ?? '').localeCompare(b.name ?? ''));
  const messages = await Promise.all(listed.map((r) => listContactMessages(r.id)));

  return (
    <>
      <PageHeader
        title="Speakers"
        tags={
          <Tag color="blue">
            {accepted.length} accepted {scope ? 'in your tracks' : 'in this call'}
          </Tag>
        }
        links={[
          <Link key="s" href={`${CFA_BASE}/submissions?call=${callId}`}>
            Submissions
          </Link>,
          <Link key="w" href={`${CFA_BASE}/review?call=${callId}`}>
            Weekly review
          </Link>,
        ]}
      />

      {scope && (
        <Banner kind="info">
          <strong>
            Speakers in the tracks you own:{' '}
            {[...scope].map((id) => trackName.get(id) ?? 'a deleted track').join(', ') || 'none yet'}.
          </strong>{' '}
          Every message you send from here is kept on the submission, where the program chair can
          read it.
        </Banner>
      )}

      <Panel>
        {calls.length > 1 || shownTracks.length > 1 ? (
          <form method="get" style={{ alignItems: 'flex-end', display: 'flex', flexWrap: 'wrap', gap: 12, marginBottom: 12 }}>
            {calls.length > 1 && (
              <div className="whova-form-group" style={{ margin: 0 }}>
                <label className="whova-form-label" htmlFor="call">
                  Call
                </label>
                <select id="call" name="call" defaultValue={callId} className="whova-text-input whova-input-lg">
                  {calls.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {shownTracks.length > 1 && (
              <div className="whova-form-group" style={{ margin: 0 }}>
                <label className="whova-form-label" htmlFor="track">
                  Track
                </label>
                <select id="track" name="track" defaultValue={track ?? ''} className="whova-text-input">
                  <option value="">All {scope ? 'your ' : ''}tracks</option>
                  {shownTracks.map((t) => (
                    <option key={t} value={t}>
                      {trackName.get(t) ?? 'No track'}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <button type="submit" className="whova-btn-main primary">
              Show
            </button>
          </form>
        ) : null}

        <Table
          stackSm
          cols={[
            { key: 'n', label: 'Speaker', className: 'cell-md' },
            { key: 't', label: 'Talk', className: 'cell-fill' },
            { key: 'k', label: 'Track', className: 'cell-sm' },
            { key: 'd', label: 'Talk details', className: 'cell-sm' },
            { key: 'c', label: 'Messages', className: 'cell-md' },
          ]}
          empty={scope ? 'No accepted talks in your tracks yet.' : 'No accepted talks yet.'}
          rows={listed.map((r, i) => {
            const sent = messages[i];
            return [
              <span key="n" data-speaker-row={r.id}>
                <strong>{r.name ?? 'No author on file'}</strong>
                {r.organisation ? (
                  <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                    {r.organisation}
                  </span>
                ) : null}
                {r.email ? (
                  <span style={{ display: 'block', fontSize: 12 }}>
                    <Email address={r.email} />
                  </span>
                ) : null}
              </span>,
              <span key="t">
                <Link href={`${CFA_BASE}/submissions/${r.id}`}>{r.title || 'Untitled'}</Link>
              </span>,
              <span key="k">{r.trackName ?? <span className="muted">none</span>}</span>,
              <span key="d">
                {r.detailsReceivedAtMs ? (
                  <Tag color="green">received</Tag>
                ) : (
                  <>
                    <Tag color="orange">waiting</Tag>
                    {r.detailsDueAtMs ? (
                      <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                        due {formatDay(dateIn(r.detailsDueAtMs, TIME_ZONE))}
                      </span>
                    ) : null}
                  </>
                )}
              </span>,
              <span key="c">
                {r.email ? <ContactAuthor submissionId={r.id} small /> : <span className="muted">no address</span>}
                <span className="muted" style={{ display: 'block', fontSize: 12, marginTop: 4 }}>
                  {sent.length === 0
                    ? 'None sent from here'
                    : `${sent.length} sent, last ${formatDay(dateIn(sent[0].atMs, TIME_ZONE))}`}
                </span>
              </span>,
            ];
          })}
        />
      </Panel>
    </>
  );
}
