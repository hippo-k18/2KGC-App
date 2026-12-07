'use server';

import { COLLECTIONS } from '@kgc/shared';
import { requireOrganizer } from '@/lib/auth';
import { appendAudit } from '@/lib/audit';

/** A badge reprinted at the desk (T535): a second copy of somebody's badge leaves a trail. */
export async function badgeReprintedAction(registrationId: string, size: string): Promise<void> {
  const actor = await requireOrganizer();
  if (!registrationId) return;
  await appendAudit({
    actor,
    action: 'badge.reprint',
    targetPath: `${COLLECTIONS.registrations}/${registrationId}`,
    targetId: registrationId,
    before: {},
    after: { size },
  });
}
