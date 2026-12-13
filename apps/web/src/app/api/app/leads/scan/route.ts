import type { NextRequest } from 'next/server';

import { scanLead } from '@/lib/app-leads-core';
import { appOptions, appPost } from '@/lib/app-route';
import { adminAuth, db } from '@/lib/firestore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/app/leads/scan` (T563): `{ sponsorId, code }`. Who the badge
 * belongs to and the consent sentence to show them. Writes nothing. The rules
 * are in `lib/app-leads-core.ts`.
 */

export const OPTIONS = appOptions;

export async function POST(req: NextRequest) {
  return appPost(
    req,
    'app.leads.scan',
    (bearer, body) =>
      scanLead({ db: db(), verifyIdToken: (t) => adminAuth().verifyIdToken(t), now: new Date() }, bearer, body),
    'Could not read that badge. Try again.',
  );
}
