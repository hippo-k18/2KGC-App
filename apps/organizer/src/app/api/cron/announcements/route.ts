import { NextResponse, type NextRequest } from 'next/server';
import { runDueAnnouncements } from '@/lib/announcement-delivery';
import { cronAuthorized } from '@/lib/cron-auth';
import { recordError } from '@/lib/errors';
import { db } from '@/lib/firestore';

/**
 * `POST /api/cron/announcements`: sends scheduled announcements when they
 * fall due, and retries a send a restart interrupted (T569).
 *
 * Posted to every minute by the droplet's `kgc-announce-cron.timer`, the same
 * arrangement and secret as `/api/cron/checkout-reminder`. With nothing
 * scheduled this is one query. Each announcement is claimed in a transaction
 * before it is sent, so an overlapping run or a press of Send now cannot send
 * it twice. Email goes on in the background after the response.
 */
export async function POST(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: 'Not allowed.' }, { status: 401 });
  try {
    return NextResponse.json(
      await runDueAnnouncements(db(), { onError: (err) => recordError('announcements.email', err) }),
    );
  } catch (err) {
    recordError('announcements.cron', err);
    return NextResponse.json({ error: 'The run failed. See the dashboard error log.' }, { status: 500 });
  }
}
