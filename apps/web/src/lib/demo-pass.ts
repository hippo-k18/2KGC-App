import { findActiveRegistration } from '@kgc/scripts/src/lib/app-sign-in';
import { ensureRegistration } from '@kgc/scripts/src/lib/fulfilment';
import { normaliseEmail } from '@kgc/scripts/src/lib/ids';
import type { Firestore } from 'firebase-admin/firestore';

/**
 * A Demo Conference sign-in gets an active "Demo pass" registration, so My
 * ticket and the badge QR work in the demo the way they do for a ticket holder.
 *
 * Only ever called with the demo store (`demoDb()`), from the `/api/demo/auth`
 * routes. `ensureRegistration` without `purchase` is the comp/hand-add path: it
 * writes `registrations` and nothing else, reads no order, and sends no email.
 * An address that already holds an active registration (a seeded team member,
 * say) is left exactly as it is.
 */
export const DEMO_PASS_TICKET_TYPE = 'Demo pass';

export async function ensureDemoPass(store: Firestore, rawEmail: string, name?: string): Promise<boolean> {
  const email = normaliseEmail(rawEmail);
  if (!email) return false;
  if (await findActiveRegistration(store, email)) return false;
  await ensureRegistration(store, { email, name: name || email, ticketType: DEMO_PASS_TICKET_TYPE });
  return true;
}
