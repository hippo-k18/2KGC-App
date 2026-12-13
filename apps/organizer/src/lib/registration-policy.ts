import 'server-only';

import {
  COLLECTIONS,
  EVENT_ID,
  type TicketTransferDoc,
  type TicketTypeDoc,
} from '@kgc/shared';
import { listWaitlist, type WaitlistEntry } from '@kgc/scripts/src/lib/waitlist';
import { heldSeats, seatsToOffer, waitlistState, type TierSeats, type WaitlistState } from '@kgc/scripts/src/lib/waitlist-core';
import { db } from './firestore';
import { recordError } from './errors';

/**
 * Tickets › 1.7 Registration Settings (T567): the transfer history and the
 * waitlist, as the screen lists them. The writes are in `@kgc/scripts`
 * (`ticket-transfer.ts`, `waitlist.ts`), shared with the website.
 */

export interface TransferRow {
  id: string;
  at?: string;
  fromName?: string;
  fromEmail: string;
  toName: string;
  toEmail: string;
  toRegistrationId: string;
  ticketType?: string;
  via: TicketTransferDoc['via'];
  actor: string;
  override: boolean;
}

/** Every transfer, newest first. One equality filter; sorted in memory. */
export async function listTransfers(): Promise<TransferRow[]> {
  try {
    const snap = await db().collection(COLLECTIONS.ticketTransfers).where('eventId', '==', EVENT_ID).get();
    return snap.docs
      .map((d) => {
        const t = d.data() as TicketTransferDoc;
        let at: string | undefined;
        try {
          at = (t.createdAt as unknown as { toDate(): Date }).toDate().toISOString();
        } catch {
          at = undefined;
        }
        return {
          id: d.id,
          at,
          fromName: t.fromName,
          fromEmail: t.fromEmail,
          toName: t.toName,
          toEmail: t.toEmail,
          toRegistrationId: t.toRegistrationId,
          ticketType: t.ticketType,
          via: t.via,
          actor: t.actor,
          override: Boolean(t.override),
        };
      })
      .sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
  } catch (err) {
    recordError('transfers.list', err);
    return [];
  }
}

export interface WaitlistTier {
  tierId: string;
  name: string;
  /** Seats that can be offered now; null when the tier has no cap. */
  free: number | null;
  held: number;
  rows: (WaitlistEntry & { state: WaitlistState })[];
}

/** The waitlist grouped by tier, in the order people joined, with free seats per tier. */
export async function waitlistByTier(now = Date.now()): Promise<WaitlistTier[]> {
  try {
    const [entries, tiers] = await Promise.all([
      listWaitlist(db()),
      db().collection(COLLECTIONS.ticketTypes).where('eventId', '==', EVENT_ID).get(),
    ]);
    const all = new Map<string, TierSeats & { name: string }>(
      tiers.docs.map((t) => [t.id, t.data() as TicketTypeDoc]),
    );
    const held = heldSeats(entries, now);
    const byTier = new Map<string, WaitlistTier>();
    for (const e of entries) {
      let group = byTier.get(e.ticketTypeId);
      if (!group) {
        const h = held.get(e.ticketTypeId) ?? 0;
        group = {
          tierId: e.ticketTypeId,
          name: all.get(e.ticketTypeId)?.name ?? e.tierName,
          free: seatsToOffer(e.ticketTypeId, all, h),
          held: h,
          rows: [],
        };
        byTier.set(e.ticketTypeId, group);
      }
      group.rows.push({ ...e, state: waitlistState(e, now) });
    }
    return [...byTier.values()];
  } catch (err) {
    recordError('waitlist.list', err);
    return [];
  }
}
