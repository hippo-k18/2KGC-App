'use server';

import { redirect } from 'next/navigation';
import { currentKiosk, exitKiosk, forgetKiosk } from '@/lib/auth';
import { getStation, kioskConfirm, kioskScan, kioskSearch, tryPin, type KioskOutcome, type KioskSearchResult } from '@/lib/kiosk';

/**
 * The kiosk's four actions (T535). Each one starts at `currentKiosk()`, the
 * kiosk's guard, never at `requireOrganizer()`: this browser holds no
 * dashboard session while it is a kiosk, so a dashboard action posted from
 * here finds nobody signed in. These four can do exactly what the kiosk
 * screen does, for the one kiosk named in the signed cookie, and nothing else. The cookie
 * holds no session (T538): the organizer's is sealed server-side and only the
 * PIN releases it.
 */

type SignedOut = { kind: 'signed-out' };

export async function kioskSearchAction(query: string): Promise<KioskSearchResult | SignedOut> {
  const kiosk = await currentKiosk();
  if (!kiosk) return { kind: 'signed-out' };
  return kioskSearch(kiosk, String(query ?? ''));
}

export async function kioskConfirmAction(handle: string, email: string): Promise<KioskOutcome | SignedOut> {
  const kiosk = await currentKiosk();
  if (!kiosk) return { kind: 'signed-out' };
  return kioskConfirm(kiosk, String(handle ?? ''), String(email ?? ''));
}

export async function kioskScanAction(code: string): Promise<KioskOutcome | SignedOut> {
  const kiosk = await currentKiosk();
  if (!kiosk) return { kind: 'signed-out' };
  return kioskScan(kiosk, String(code ?? ''));
}

export type ExitResult = { ok: false; locked: boolean; left: number } | SignedOut;

/** Leave the kiosk with the PIN. On success the dashboard session comes back. */
export async function kioskExitAction(pin: string): Promise<ExitResult> {
  const kiosk = await currentKiosk();
  if (!kiosk) return { kind: 'signed-out' };
  const verdict = await tryPin(kiosk, String(pin ?? ''));
  if (!verdict.ok) return verdict.ended ? { kind: 'signed-out' } : { ok: false, locked: verdict.locked, left: verdict.left };
  await exitKiosk(verdict.sealed);
  redirect('/attendees/check-in-and-checkout/kiosk-check-in');
}

/**
 * Drop a kiosk whose organizer session has ended (signed out everywhere,
 * removed from the team, expired). Signs nobody in: it ends at the sign-in page.
 */
export async function kioskForgetAction(): Promise<void> {
  const kiosk = await currentKiosk();
  // A kiosk that is still running is left alone: only the PIN ends that.
  if (kiosk && (await getStation(kiosk.stationId))) return;
  await forgetKiosk();
  redirect('/login');
}
