/**
 * Copying the three hotel Link documents into `hotels` (T610). Run through
 * `scripts/ops/t610-copy-hotel-links.ts`. The documents are only ever read.
 */
import type { Firestore } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID, checkHotel, type DocumentDoc, type HotelInput } from '@kgc/shared';

/** As published on https://www.knowledgegraph.tech/documents on 2026-12-20, in that order. */
export const HOTEL_LINKS = [
  {
    title: 'Hotel Hendricks: KGC group rate',
    url: 'https://be.synxis.com/?Hotel=6287&Chain=12125&arrive=2027-05-02&depart=2027-05-08&group=2705KNOWLE',
  },
  {
    title: 'Best Western Premier Herald Square: KGC group rate',
    url: 'https://www.bestwestern.com/en-us/book/rooms/33152?groupId=P96TS2V3&checkIn=2027-05-03&checkOut=2027-05-07',
  },
  {
    title: 'Holiday Inn Express Manhattan Times Square South: KGC group rate',
    url: 'https://www.ihg.com/redirect?path=rates&brandCode=EX&regionCode=1&localeCode=en&checkInMonthYear=042027&checkInDate=2&checkOutDate=8&checkOutMonthYear=042027&hotelCode=NYCTS&GPC=KGC&numberOfAdults=1&numberOfRooms=1&adjustMonth=false&showApp=true&monthIndex=00',
  },
] as const;

/**
 * A document's own words, sorted into a hotel's fields. Nothing is added: the
 * address is taken only from a description that opens with a street address, the
 * rest of it becomes the rate text, and the book-by date and note stay blank.
 */
export function hotelFromDocument(d: Pick<DocumentDoc, 'title' | 'description' | 'url'>): HotelInput {
  const description = (d.description ?? '').trim();
  const m = /^(\d+ [^.]*\b(?:Street|St|Avenue|Ave|Broadway))\.\s*(.*)$/s.exec(description);
  return {
    name: d.title.replace(/:\s*KGC group rate\s*$/i, '').trim(),
    url: d.url,
    address: m?.[1] ?? '',
    rate: (m ? m[2]! : description).replace(/\.$/, ''),
    bookBy: '',
    note: '',
  };
}

export interface CopyResult {
  created: string[];
  problems: string[];
}

/**
 * Copies each listed document, found by its link or its title, into an empty
 * hotels list. Once the list has any hotel it refuses outright: by then the
 * hotels belong to the dashboard, and a hotel somebody removed must not come
 * back (T614). If any of the three is missing or unfit, nothing is written.
 */
export async function copyHotelLinks(
  db: Firestore,
  { apply, log = () => {} }: { apply: boolean; log?: (line: string) => void },
): Promise<CopyResult> {
  const result: CopyResult = { created: [], problems: [] };
  const hotels = db.collection(COLLECTIONS.hotels);
  const [docs, existing] = await Promise.all([
    db.collection(COLLECTIONS.documents).where('eventId', '==', EVENT_ID).get(),
    hotels.where('eventId', '==', EVENT_ID).get(),
  ]);
  if (!existing.empty) {
    result.problems.push(
      `The hotels list already has ${existing.size} ${existing.size === 1 ? 'hotel' : 'hotels'}, so this has run before or somebody has added hotels on the dashboard. Copying again could bring back a hotel that was removed. Edit the list on Content > Hotels instead.`,
    );
    return result;
  }
  let order = 0;

  const writes: { id: string; data: Record<string, unknown> }[] = [];
  for (const want of HOTEL_LINKS) {
    const published = docs.docs.filter((d) => d.data().status === 'published');
    const found =
      published.find((d) => d.data().url === want.url) ?? published.find((d) => d.data().title === want.title);
    if (!found) {
      result.problems.push(`No published document for "${want.title}".`);
      continue;
    }
    const { hotel, errors } = checkHotel(hotelFromDocument(found.data() as DocumentDoc));
    if (Object.keys(errors).length > 0) {
      result.problems.push(`documents/${found.id}: ${Object.values(errors).join(' ')}`);
      continue;
    }
    const { name, url, ...rest } = hotel;
    const filled = Object.fromEntries(Object.entries(rest).filter(([, v]) => v));
    const data = { eventId: EVENT_ID, name, url, ...filled, visible: true, order: order++ };
    log(`documents/${found.id} -> hotels/${found.id}\n${JSON.stringify(data, null, 2)}`);
    writes.push({ id: found.id, data });
  }

  if (!apply || result.problems.length > 0) return result;
  const batch = db.batch();
  const now = new Date();
  for (const w of writes) batch.create(hotels.doc(w.id), { ...w.data, createdAt: now, updatedAt: now });
  await batch.commit();
  result.created = writes.map((w) => w.id);
  return result;
}
