import 'server-only';

import { AsyncLocalStorage } from 'node:async_hooks';
import {
  COLLECTIONS,
  EVENT_ID,
  SETTINGS_DEFAULTS,
  SETTINGS_KEYS,
  usable,
  type RegistrationPolicySettings,
} from '@kgc/shared';
import { readWaitlistToken } from '@kgc/scripts/src/lib/waitlist-token';
import { usableOffer, waitlistHolds, type WaitlistEntry } from '@kgc/scripts/src/lib/waitlist';
import { db } from './firestore';

/**
 * Ticket transfers and the waitlist, as the website sees them (T567).
 * Organizers set both on Tickets › 1.7 Registration Settings.
 */

/** `settings/registrationPolicy`, with defaults (both off). Never throws. */
export async function registrationPolicy(): Promise<RegistrationPolicySettings> {
  const defaults = SETTINGS_DEFAULTS.registrationPolicy;
  try {
    const doc = await db().collection(COLLECTIONS.settings).doc(SETTINGS_KEYS.registrationPolicy).get();
    const data = doc.data() as { eventId?: string; values?: unknown } | undefined;
    if (!doc.exists || data?.eventId !== EVENT_ID) return { ...defaults };
    return { ...defaults, ...usable(defaults, data.values) };
  } catch (err) {
    console.error('[registration-policy] could not read the settings; transfers and the waitlist stay off', err);
    return { ...defaults };
  }
}

/**
 * The offer link being used on this request, if any.
 *
 * The catalogue counts every live waitlist offer as a taken seat, so the
 * public cannot buy a seat that is being held for somebody. The holder of the
 * offer must still see it: the checkout page and `startCheckout` run their
 * catalogue reads inside `withWaitlistClaim`, and the catalogue leaves that one
 * offer out. Request-scoped rather than a parameter, because the reads happen
 * several calls deep (prices, capacity, the Workshops check) and every one of
 * them has to agree.
 */
const claimScope = new AsyncLocalStorage<{ waitlistId: string }>();

export function withWaitlistClaim<T>(waitlistId: string | undefined, fn: () => Promise<T>): Promise<T> {
  return waitlistId ? claimScope.run({ waitlistId }, fn) : fn();
}

/** Seats held by live offers per tier, minus the one this request is claiming. Empty on any failure. */
export async function heldSeatsNow(): Promise<Map<string, number>> {
  try {
    return await waitlistHolds(db(), Date.now(), claimScope.getStore()?.waitlistId);
  } catch (err) {
    console.error('[registration-policy] could not read waitlist holds', err);
    return new Map();
  }
}

/** The offer behind a `w` token, if it is still good (for `tierId` when given). */
export async function offerFromToken(token: string | undefined, tierId?: string): Promise<WaitlistEntry | null> {
  if (!token) return null;
  const id = readWaitlistToken(token);
  if (!id) return null;
  try {
    return await usableOffer(db(), id, Date.now(), tierId);
  } catch (err) {
    console.error('[registration-policy] could not read the waitlist offer', err);
    return null;
  }
}
