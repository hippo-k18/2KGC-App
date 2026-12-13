import { NextResponse, type NextRequest } from 'next/server';
import { cronAuthorized } from '@/lib/cron-auth';
import { recordError } from '@/lib/errors';
import { runSponsorRollup } from '@/lib/sponsor-stats';

/**
 * `POST /api/cron/sponsor-stats`: the sponsor roll-up (T566).
 *
 * Posted to every 15 minutes by the droplet's `kgc-sponsor-stats-cron.timer`,
 * the same arrangement and secret as `/api/cron/checkout-reminder`. A run
 * redoes only the days with new events since the last one; `?full=1` redoes
 * everything. A run that finds another one holding the lock answers 200 with
 * `busy: true` and does nothing.
 */
export async function POST(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: 'Not allowed.' }, { status: 401 });
  try {
    const full = request.nextUrl.searchParams.get('full') === '1';
    return NextResponse.json(await runSponsorRollup({ now: new Date(), full }));
  } catch (err) {
    recordError('sponsor-stats.cron', err);
    return NextResponse.json({ error: 'The run failed. See the dashboard error log.' }, { status: 500 });
  }
}
