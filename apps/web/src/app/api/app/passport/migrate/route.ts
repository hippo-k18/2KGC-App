import type { NextRequest } from 'next/server';

import { migrateStamps } from '@/lib/app-sponsor-core';
import { appOptions, appPost } from '@/lib/app-route';
import { adminAuth, db } from '@/lib/firestore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/app/passport/migrate` (T566):
 * `{ boothIds }`, carry over stamps kept on the phone before booth codes, as never-counted device stamps.
 * The rules are in `lib/app-sponsor-core.ts`.
 */

export const OPTIONS = appOptions;

export async function POST(req: NextRequest) {
  return appPost(
    req,
    'app.passport.migrate',
    (bearer, body) =>
      migrateStamps({ db: db(), verifyIdToken: (t) => adminAuth().verifyIdToken(t), now: new Date() }, bearer, body),
    'Could not carry over your stamps. They are still on this phone.',
  );
}
