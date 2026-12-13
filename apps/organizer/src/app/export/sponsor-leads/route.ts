import type { NextRequest } from 'next/server';
import { exportAccess } from '@/lib/auth';
import { csvResponse } from '@/lib/csv';
import { recordError } from '@/lib/errors';
import { eventTimeZone } from '@/lib/event';
import { getSponsor } from '@/lib/data';
import { sponsorLeadsExport } from '@/lib/sponsor-leads';
import { sponsorLeadsFilename } from '@/lib/sponsor-leads-core';
import { isDocId } from '@/lib/team-core';

export const dynamic = 'force-dynamic';

/**
 * One sponsor's scanned leads as a CSV (T563): `/export/sponsor-leads?sponsor={id}`.
 *
 * A static sibling of `/export/{kind}` because it takes a sponsor, which the
 * registry's exports do not. The same reasons apply as there: it sits outside
 * the `(dash)` group so it does its own sign-in check, and `exportAccess`
 * answers 401/403 rather than redirecting a download to a login page.
 * `sponsor-leads` belongs to the Sponsors role and to Sponsor manager, the
 * two roles that open Sponsor Manager (`team-core.ts`).
 *
 * Reads `sponsors/{id}/leads` for the one id named and nothing else.
 */
export async function GET(req: NextRequest) {
  const access = await exportAccess('sponsor-leads');
  if (access === 'signed-out') {
    return new Response('Not signed in.\n', { status: 401, headers: { 'Content-Type': 'text/plain' } });
  }
  if (access === 'forbidden') {
    return new Response('Your role does not include this export.\n', {
      status: 403,
      headers: { 'Content-Type': 'text/plain' },
    });
  }
  const id = req.nextUrl.searchParams.get('sponsor') ?? '';
  if (!isDocId(id) || !(await getSponsor(id))) {
    return new Response('That sponsor is no longer on the list.\n', {
      status: 404,
      headers: { 'Content-Type': 'text/plain' },
    });
  }
  try {
    const { csv } = await sponsorLeadsExport(id, await eventTimeZone());
    return csvResponse(csv, sponsorLeadsFilename(id, new Date()));
  } catch (err) {
    recordError('export.sponsorLeads', err);
    return new Response('Could not build the file. Try again.\n', {
      status: 500,
      headers: { 'Content-Type': 'text/plain' },
    });
  }
}
