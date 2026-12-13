import type { NextRequest } from 'next/server';

import { recordSponsorEvents } from '@/lib/app-sponsor-core';
import { appOptions, appPost } from '@/lib/app-route';
import { adminAuth, db } from '@/lib/firestore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/app/sponsor-events` (T566):
 * `{ events }`, banner impressions and taps, profile views and document opens from the app, added to today's capped counts.
 * The rules are in `lib/app-sponsor-core.ts`.
 */

export const OPTIONS = appOptions;

export async function POST(req: NextRequest) {
  return appPost(
    req,
    'app.sponsorEvents',
    (bearer, body) =>
      recordSponsorEvents({ db: db(), verifyIdToken: (t) => adminAuth().verifyIdToken(t), now: new Date() }, bearer, body),
    'Could not record that. It will be sent again.',
  );
}
