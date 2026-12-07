import 'server-only';

import { FieldValue } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID, type BoothDoc, type ExhibitorDoc } from '@kgc/shared';
import { db } from './firestore';
import { recordError } from './errors';
import { listingFor, sameListing } from './exhibitor-listing-core';

/**
 * The dashboard's writer of `exhibitorListings/{id}` (T523). See
 * `exhibitor-listing-core.ts` for the rules and why this exists beside the
 * undeployed trigger.
 *
 * Never writes `exhibitors` or `booths`, for the loop reason the trigger gives.
 */
export async function syncExhibitorListing(exhibitorId: string): Promise<'published' | 'removed' | 'unchanged'> {
  const store = db();
  const [exSnap, boothSnap] = await Promise.all([
    store.collection(COLLECTIONS.exhibitors).doc(exhibitorId).get(),
    store.collection(COLLECTIONS.booths).where('exhibitorId', '==', exhibitorId).get(),
  ]);
  const exhibitor = exSnap.exists ? (exSnap.data() as ExhibitorDoc) : undefined;
  const next = listingFor(exhibitorId, exhibitor, boothSnap.docs.map((d) => d.data() as BoothDoc));
  const ref = store.collection(COLLECTIONS.exhibitorListings).doc(exhibitorId);
  if (!next) {
    const had = (await ref.get()).exists;
    if (had) await ref.delete();
    return had ? 'removed' : 'unchanged';
  }
  const current = await ref.get();
  const stored = current.data();
  if (sameListing(stored, next)) return 'unchanged';
  await ref.set({
    ...next,
    createdAt: stored?.createdAt ?? FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  return 'published';
}

/**
 * Best effort after a save: the exhibitor record is the truth and is already
 * written, so a failed projection is logged rather than turned into a failed
 * save. "Publish to the app" on Exhibitor Manager runs `syncAllExhibitorListings`
 * to catch up.
 */
export async function syncExhibitorListingQuietly(exhibitorId: string | undefined | null): Promise<void> {
  if (!exhibitorId) return;
  try {
    await syncExhibitorListing(exhibitorId);
  } catch (err) {
    recordError('exhibitorListing.sync', err);
  }
}

/** Every exhibitor on the event, plus any listing whose exhibitor is gone. */
export async function syncAllExhibitorListings(): Promise<{ published: number; removed: number; unchanged: number }> {
  const store = db();
  const [ex, listings] = await Promise.all([
    store.collection(COLLECTIONS.exhibitors).where('eventId', '==', EVENT_ID).get(),
    store.collection(COLLECTIONS.exhibitorListings).where('eventId', '==', EVENT_ID).get(),
  ]);
  const ids = new Set([...ex.docs.map((d) => d.id), ...listings.docs.map((d) => d.id)]);
  const out = { published: 0, removed: 0, unchanged: 0 };
  for (const id of ids) out[await syncExhibitorListing(id)] += 1;
  return out;
}
