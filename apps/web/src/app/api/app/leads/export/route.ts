import type { NextRequest } from 'next/server';

import { sendLeadsExport } from '@kgc/scripts/src/lib/email';
import { exportLeads } from '@/lib/app-leads-core';
import { appOptions, appPost } from '@/lib/app-route';
import { siteEvent } from '@/lib/data';
import { adminAuth, db } from '@/lib/firestore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/app/leads/export` (T563): `{ sponsorId }`. Mails the stand's
 * leads as a spreadsheet to the caller's own sign-in address. Five an hour.
 * The rules are in `lib/app-leads-core.ts`.
 */

export const OPTIONS = appOptions;

export async function POST(req: NextRequest) {
  return appPost(
    req,
    'app.leads.export',
    (bearer, body) =>
      exportLeads(
        {
          db: db(),
          verifyIdToken: (t) => adminAuth().verifyIdToken(t),
          now: new Date(),
          sendLeadsExport,
          timeZone: async () => (await siteEvent()).timeZone,
        },
        bearer,
        body,
      ),
    'Could not send your leads. Try again.',
  );
}
