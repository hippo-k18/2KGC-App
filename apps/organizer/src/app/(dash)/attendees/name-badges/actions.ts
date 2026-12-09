'use server';

import { revalidatePath } from 'next/cache';
import { requireOrganizer } from '@/lib/auth';
import { badgeSize } from '@/lib/kiosk-core';
import { saveSettings, SETTINGS_KEYS } from '@/lib/settings';

export interface BadgeLayoutState {
  ok?: boolean;
  error?: string;
}

/** The badge the kiosk prints and the desk reprints (T535). Every field named on every save. */
export async function saveBadgeLayoutAction(_prev: BadgeLayoutState, formData: FormData): Promise<BadgeLayoutState> {
  const actor = await requireOrganizer();
  const saved = await saveSettings(
    SETTINGS_KEYS.badgeLayout,
    {
      size: badgeSize(formData.get('size')),
      showTitle: formData.get('showTitle') === 'on',
      showCompany: formData.get('showCompany') === 'on',
      showLogo: formData.get('showLogo') === 'on',
    },
    actor,
  );
  if (!saved.ok) return { error: saved.error };
  revalidatePath('/attendees/name-badges');
  return { ok: true };
}
