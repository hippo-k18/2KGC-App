'use server';

import { enterKiosk, requireOrganizer } from '@/lib/auth';
import { recordError } from '@/lib/errors';
import { startStation } from '@/lib/kiosk';
import { KIOSK_PATH, badgeSize } from '@/lib/kiosk-core';

export interface StartKioskState {
  error?: string;
  /** Started: the form loads the kiosk with a full page load (see `KioskSetupForm`). */
  started?: string;
}

/**
 * Start a kiosk on this browser (T535): save the station, then lock the
 * browser into it. From here until somebody types the PIN, this browser shows
 * the kiosk and nothing else, and the organizer's session is held in the kiosk
 * cookie rather than the session cookie (`enterKiosk()`).
 */
export async function startKioskAction(_prev: StartKioskState, formData: FormData): Promise<StartKioskState> {
  const actor = await requireOrganizer();
  const pin = String(formData.get('pin') ?? '').trim();
  const pin2 = String(formData.get('pin2') ?? '').trim();
  if (pin !== pin2) return { error: 'The two PINs are different.' };

  let id: string;
  try {
    const started = await startStation({
      name: String(formData.get('station') ?? ''),
      listId: String(formData.get('list') ?? ''),
      badgeEnabled: formData.get('badge') === 'on',
      badgeSize: badgeSize(formData.get('size')),
      pin,
      actor,
    });
    if (!started.ok) return { error: started.error };
    id = started.id;
  } catch (err) {
    recordError('kiosk.start', err);
    return { error: err instanceof Error ? err.message : 'Could not start the kiosk.' };
  }
  await enterKiosk(id);
  // Not `redirect()`: a client-side navigation would keep this page's React
  // data, staff addresses included, in the kiosk's document (T542). The form
  // does a full page load instead.
  return { started: KIOSK_PATH };
}
