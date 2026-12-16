import 'server-only';

import { after } from 'next/server';
import type { Firestore } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID, type RegistrationDoc } from '@kgc/shared';
import { limitId, perHourAndDay, takeAllowance } from '@kgc/scripts/src/lib/rate-limit';
import { sendMerchLink } from './email';
import { db } from './firestore';
import { requestMerchLinkCore, type MerchLinkState, type MerchLinkTicket } from './merch-link-core';
import { mintOrderToken } from './order-token';

/** Per connection: room for a venue behind one address, not for a script. */
const PER_IP = perHourAndDay(20, 100);
/** Per address: a couple of retries, then quiet. */
const PER_EMAIL = perHourAndDay(3, 6);

/** The first active ticket this address holds, for this event. */
async function findTicket(email: string): Promise<MerchLinkTicket | null> {
  const snap = await db().collection(COLLECTIONS.registrations).where('email', '==', email).get();
  const reg = snap.docs
    .map((d) => ({ id: d.id, r: d.data() as RegistrationDoc }))
    .find(({ r }) => r.eventId === EVENT_ID && (!r.status || r.status === 'active'));
  return reg ? { registrationId: reg.id, email: reg.r.email, name: reg.r.name ?? '' } : null;
}

/** "Find my ticket" on `/tickets/merch` (T582). See `merch-link-core.ts`. */
export function requestMerchLink(input: { email: unknown; ip: string | undefined; origin: string }): Promise<MerchLinkState> {
  const store = db() as unknown as Firestore;
  return requestMerchLinkCore(
    { email: input.email, ip: input.ip },
    {
      ipAllowed: (ip) =>
        ip ? takeAllowance(store, [{ id: limitId('merchLink', 'ip', ip), kind: 'merchLink-ip', caps: PER_IP }]) : Promise.resolve(true),
      emailAllowed: (email) =>
        takeAllowance(store, [{ id: limitId('merchLink', 'email', email), kind: 'merchLink-email', caps: PER_EMAIL }]),
      findTicket,
      merchUrl: (rid) => `${input.origin}/tickets/merch?t=${encodeURIComponent(mintOrderToken({ rid }))}`,
      send: (m) => sendMerchLink(m),
      defer: (task) => after(task),
    },
  );
}
