import type { NextRequest } from 'next/server';

import { refreshStaff } from '@/lib/app-leads-core';
import { appOptions, appPost } from '@/lib/app-route';
import { adminAuth, db } from '@/lib/firestore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/app/staff/refresh` (T563): `{}` with `Authorization: Bearer <ID
 * token>`. Brings the caller's `exhibitorStaff` claim in line with the staff
 * lists and answers `{ changed, sponsors: [{ id, name, boothLocation? }] }`.
 * The rules are in `lib/app-leads-core.ts`.
 */

export const OPTIONS = appOptions;

export async function POST(req: NextRequest) {
  return appPost(
    req,
    'app.staff.refresh',
    (bearer) =>
      refreshStaff(
        { db: db(), auth: adminAuth(), verifyIdToken: (t) => adminAuth().verifyIdToken(t), now: new Date() },
        bearer,
      ),
    'Could not check your stand access. Try again.',
  );
}
