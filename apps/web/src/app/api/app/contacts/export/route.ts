import type { NextRequest } from 'next/server';

import { sendContactsExport } from '@kgc/scripts/src/lib/email';
import { exportContacts } from '@/lib/app-contacts-core';
import { appOptions, appPost } from '@/lib/app-route';
import { siteEvent } from '@/lib/data';
import { adminAuth, db } from '@/lib/firestore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `POST /api/app/contacts/export` (T563): `{ format: 'csv' | 'vcard' | 'both' }`.
 * Mails the caller's My Contacts to their own sign-in address. Five an hour.
 * The rules are in `lib/app-contacts-core.ts`.
 */

export const OPTIONS = appOptions;

export async function POST(req: NextRequest) {
  return appPost(
    req,
    'app.contacts.export',
    (bearer, body) =>
      exportContacts(
        {
          db: db(),
          verifyIdToken: (t) => adminAuth().verifyIdToken(t),
          now: new Date(),
          sendContactsExport,
          timeZone: async () => (await siteEvent()).timeZone,
        },
        bearer,
        body,
      ),
    'Could not send your contacts. Try again.',
  );
}
