import Link from 'next/link';
import { requireOrganizer } from '@/lib/auth';
import { ROUTES } from '@/lib/nav';
import { EmptyState, PageHeader, Panel } from '../../ui';

export const dynamic = 'force-dynamic';

/**
 * Virtual & Hybrid › Attendance Gamification.
 *
 * Points for joining sessions, a leaderboard, prizes.
 *
 * ── Two objections, and the second is the one that decides it ───────────────
 *
 * The score would be computed from session check-ins, and a session check-in is
 * a badge scan at a door. Points per scan makes the optimal strategy "be
 * scanned in as many rooms as possible", which is precisely the behaviour a
 * conference with parallel tracks does not want: a full room of people staying
 * for the whole talk scores identically to four doorway appearances.
 *
 * And a public leaderboard names attendees and their movements. This project
 * keeps a separate `directory` projection precisely so an attendee who opts out
 * has no record leaving the server; a leaderboard would need an opt-in of its
 * own, and an opt-in leaderboard with twelve participants is not a leaderboard.
 *
 * Neither of those is a reason to describe the feature on screen. The
 * attendance data behind it is real and is reported without a score at
 * Analytics & Exports and Attendee Activity, both linked below.
 *
 * T555 answered both inside Engagement › Gamification: a check-in is one
 * action among many with a daily limit, and the leaderboard has its own
 * opt-out. This screen points there.
 */
export default async function AttendanceGamificationPage() {
  await requireOrganizer();
  return (
    <>
      <PageHeader
        title="Attendance Gamification"
        links={[
          <Link key="a" href={ROUTES.analyticsExports}>
            Analytics &amp; Exports
          </Link>,
          <Link key="c" href={ROUTES.checkIn}>
            Check-in
          </Link>,
          <Link key="v" href="/virtual-and-hybrid/attendee-activity">
            Attendee Activity
          </Link>,
        ]}
      />

      <Panel>
        <EmptyState
          action={
            <Link href={ROUTES.gamification} className="whova-btn-main secondary">
              Open Gamification
            </Link>
          }
        >
          <p className="empty-title">Points for attending are part of Gamification</p>
          <p className="empty-sub">
            Checking in to the event or a session earns points on the leaderboard. Set the points and the daily
            limit on Engagement › Gamification.
          </p>
        </EmptyState>
      </Panel>
    </>
  );
}
