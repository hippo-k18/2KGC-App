import { NextResponse, type NextRequest } from 'next/server';
import { runLiveTallyLoop } from '@kgc/scripts/src/lib/poll-tally';
import { cronAuthorized } from '@/lib/cron-auth';
import { recordError } from '@/lib/errors';
import { db } from '@/lib/firestore';

/**
 * `POST /api/cron/polls`: the live poll tally (T569).
 *
 * Posted to once a minute by the droplet's `kgc-polls-cron.timer`, the same
 * arrangement and secret as `/api/cron/checkout-reminder`. One request ticks
 * every 5 seconds for 55 seconds, recounting each open poll with live results
 * on, so attendees' phones follow the votes within a few seconds. With no
 * poll open a tick is one read. See `scripts/src/lib/poll-tally.ts`.
 */
export async function POST(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: 'Not allowed.' }, { status: 401 });
  try {
    return NextResponse.json(await runLiveTallyLoop(db()));
  } catch (err) {
    recordError('polls.cron', err);
    return NextResponse.json({ error: 'The run failed. See the dashboard error log.' }, { status: 500 });
  }
}
