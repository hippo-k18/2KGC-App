import { NextResponse, type NextRequest } from 'next/server';
import { recomputeEngagement } from '@kgc/scripts/src/lib/engagement';
import { cronAuthorized } from '@/lib/cron-auth';
import { recordError } from '@/lib/errors';
import { db } from '@/lib/firestore';

/**
 * `POST /api/cron/engagement`: recomputes every engagement score and the
 * public leaderboard from the source documents (T555).
 *
 * Posted to every 10 minutes by the droplet's `kgc-engagement-cron.timer`, the
 * same arrangement and secret as `/api/cron/checkout-reminder`. While
 * gamification is off this is two reads. The recompute is idempotent, so an
 * overlapping or repeated run writes nothing new.
 */
export async function POST(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: 'Not allowed.' }, { status: 401 });
  try {
    return NextResponse.json(await recomputeEngagement(db()));
  } catch (err) {
    recordError('engagement.cron', err);
    return NextResponse.json({ error: 'The run failed. See the dashboard error log.' }, { status: 500 });
  }
}
