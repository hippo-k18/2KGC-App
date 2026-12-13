import type { NextRequest } from 'next/server';

import { saveLead } from '@/lib/app-leads-core';
import { appOptions, appPost } from '@/lib/app-route';
import { adminAuth, db } from '@/lib/firestore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/app/leads/save` (T563): `{ sponsorId, code, rating?, tags?,
 * note?, answers? }`, after the attendee agreed. The person is resolved again
 * from the code; nothing about them is taken from the request. The rules are
 * in `lib/app-leads-core.ts`.
 */

export const OPTIONS = appOptions;

export async function POST(req: NextRequest) {
  return appPost(
    req,
    'app.leads.save',
    (bearer, body) =>
      saveLead({ db: db(), verifyIdToken: (t) => adminAuth().verifyIdToken(t), now: new Date() }, bearer, body),
    'Could not save that lead. Try again.',
  );
}
