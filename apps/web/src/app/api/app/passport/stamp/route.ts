import type { NextRequest } from 'next/server';

import { stampBooth } from '@/lib/app-sponsor-core';
import { appOptions, appPost } from '@/lib/app-route';
import { adminAuth, db } from '@/lib/firestore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/app/passport/stamp` (T566):
 * `{ code }`, stamp the caller's booth passport at the booth whose printed code this is.
 * The rules are in `lib/app-sponsor-core.ts`.
 */

export const OPTIONS = appOptions;

export async function POST(req: NextRequest) {
  return appPost(
    req,
    'app.passport.stamp',
    (bearer, body) =>
      stampBooth({ db: db(), verifyIdToken: (t) => adminAuth().verifyIdToken(t), now: new Date() }, bearer, body),
    'Could not stamp your passport. Try again.',
  );
}
