import { collection, query, where } from 'firebase/firestore';

import { COLLECTIONS, EVENT_ID, compareHotels, servableHotel, type HotelDoc, type WithId } from '@kgc/shared';

import { getDb } from '@/lib/firebase/client';
import { useCollection } from '@/lib/data/use-collection';

export type Hotel = WithId<HotelDoc>;

/**
 * The hotels on show, from the dashboard's Content › Hotels (T610).
 *
 * `visible == true` is what makes the read permitted: `firestore.rules` refuses
 * the whole query without it. Two equalities need no composite index.
 *
 * The last list is kept on the phone, so the addresses are still there for
 * somebody who has just landed with no signal.
 */
export function useHotels() {
  const { data, error, status, retry } = useCollection<Hotel>(
    () =>
      query(
        collection(getDb(), COLLECTIONS.hotels),
        where('eventId', '==', EVENT_ID),
        where('visible', '==', true),
      ),
    [],
    (id, d) => ({ id, ...d }) as Hotel,
    compareHotels,
    { snapshot: 'hotels' },
  );
  return { hotels: data?.filter(servableHotel) ?? null, error, status, retry };
}
