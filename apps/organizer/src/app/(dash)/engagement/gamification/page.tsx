import Link from 'next/link';
import { ENGAGEMENT_BOARD_SIZE } from '@kgc/shared';
import { requireOrganizer } from '@/lib/auth';
import { listLeaderboard, readBoard, readGamification } from '@/lib/gamification';
import { ROUTES } from '@/lib/nav';
import { stampOfInstant, stampOfMillis } from '@/lib/time';
import { EmptyState, PageHeader, Panel, StatTiles, Table, Tag } from '../../ui';
import { GamificationForm, RecomputeButton, ResetScoresForm } from './gamification-form';

export const dynamic = 'force-dynamic';

/**
 * Engagement › Gamification (T555).
 *
 * Whova's Leaderboard: points for taking part, a public top list in the app,
 * and prizes. The organizer turns it on, sets the points and daily limits,
 * writes the prizes text, and sees every score here.
 *
 * No phone writes a score. `recomputeEngagement()` (`@kgc/scripts`) works the
 * scores out from the documents people's actions already leave behind, every
 * ten minutes on the droplet timer (`/api/cron/engagement`), after every save
 * here, and on Recompute now. Reset scores sets `resetAtMs` so earlier actions
 * stop counting; nothing is deleted.
 */
export default async function GamificationPage() {
  await requireOrganizer();
  const [settings, board, rows] = await Promise.all([readGamification(), readBoard(), listLeaderboard()]);
  const v = settings.values;
  const ranked = rows.filter((r) => r.rank !== null).length;
  const listed = rows.filter((r) => r.listed).length;

  return (
    <>
      <PageHeader
        title="Gamification"
        info={
          <>
            <strong>Points and a leaderboard</strong>
            <p>
              Attendees earn points for posting, replying, asking questions, voting, chatting, checking in and visiting
              booths. Scores are worked out on the server every ten minutes, so nobody can give themselves points.
            </p>
          </>
        }
        tags={
          <Tag color={v.enabled ? 'green' : 'grey'} small>
            {v.enabled ? 'On' : 'Off'}
          </Tag>
        }
        links={[
          <Link key="c" href={ROUTES.moderateBoard}>
            Community Board
          </Link>,
          <Link key="s" href={ROUTES.sessionChats}>
            Session Chats
          </Link>,
          <Link key="a" href={ROUTES.analyticsExports}>
            Analytics &amp; Exports
          </Link>,
        ]}
      />

      <StatTiles
        tiles={[
          { label: 'People with points', value: rows.length },
          { label: 'Ranked', value: ranked, sub: 'not counting staff or speakers left off' },
          { label: 'On the public leaderboard', value: listed },
        ]}
      />

      <Panel>
        <h2 className="section-header">Settings</h2>
        <GamificationForm values={v} />
        {settings.updatedBy && (
          <p className="body-2 muted" style={{ marginBottom: 0, marginTop: 12 }}>
            Last changed by {settings.updatedBy}
            {settings.updatedAt ? ` on ${stampOfInstant(settings.updatedAt)}` : ''}.
          </p>
        )}
      </Panel>

      <Panel>
        <div style={{ alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: 12, marginBottom: 12 }}>
          <h2 className="section-header" style={{ margin: 0 }}>
            Leaderboard
          </h2>
          <span style={{ flex: 1 }} />
          <RecomputeButton />
          <a href="/export/engagement-leaderboard" className="whova-btn-main small secondary">
            Export CSV
          </a>
        </div>
        <p className="body-2 muted">
          {board?.updatedAt ? `The app's leaderboard last changed on ${stampOfInstant(board.updatedAt)}. ` : ''}
          It updates every ten minutes. The app shows the top {ENGAGEMENT_BOARD_SIZE}, leaving out people who opted
          out.
          {v.startsAtMs ? ` Points count from ${stampOfMillis(v.startsAtMs)}, when gamification was first switched on.` : ''}
          {v.resetAtMs ? ` Scores were reset on ${stampOfMillis(v.resetAtMs)}.` : ''}
        </p>
        <Table
          cols={[
            { key: 'rank', label: 'Rank', className: 'cell-xs' },
            { key: 'name', label: 'Name', className: 'cell-fill' },
            { key: 'company', label: 'Company', className: 'cell-sm' },
            { key: 'points', label: 'Points', className: 'cell-xs' },
            { key: 'shown', label: 'In the app', className: 'cell-md' },
          ]}
          rows={rows.map((r) => [
            <span key="r">{r.rank ?? ''}</span>,
            <span key="n">
              {r.name}
              {r.title ? <span className="muted"> · {r.title}</span> : null}
            </span>,
            <span key="c">{r.company}</span>,
            <strong key="p">{r.points}</strong>,
            r.listed ? (
              <Tag key="s" color="green" small>
                On the leaderboard
              </Tag>
            ) : (
              <span key="s" className="muted">
                {r.shown}
              </span>
            ),
          ])}
          empty={
            <EmptyState compact>
              <p className="empty-title">No points yet</p>
              <p className="empty-sub">
                {v.enabled
                  ? 'Scores show up here once people start taking part.'
                  : 'Turn gamification on and scores show up here once people start taking part.'}
              </p>
            </EmptyState>
          }
        />
      </Panel>

      <Panel>
        <h2 className="section-header">Reset scores</h2>
        <ResetScoresForm />
      </Panel>
    </>
  );
}
