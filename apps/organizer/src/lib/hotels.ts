import 'server-only';
import { FieldValue } from 'firebase-admin/firestore';
import {
  COLLECTIONS,
  EVENT_ID,
  checkHotel,
  compareHotels,
  hotelUrl,
  type HotelDoc,
  type HotelInput,
  type WithId,
} from '@kgc/shared';
import { appendAudit, diff } from './audit';
import { db } from './firestore';

/**
 * The hotel booking links (T610): reads for Content › Hotels, and its writes.
 *
 * `order` is rewritten as 0, 1, 2… over the whole list on every move, inside a
 * transaction, so two hotels can never share a place and an Up always moves.
 */
export type HotelRow = WithId<HotelDoc>;
type Actor = Parameters<typeof appendAudit>[0]['actor'];
export type HotelMove = 'up' | 'down';

const all = () => db().collection(COLLECTIONS.hotels).where('eventId', '==', EVENT_ID);
const ref = (id: string) => db().collection(COLLECTIONS.hotels).doc(id);
const rowsOf = (snap: FirebaseFirestore.QuerySnapshot): HotelRow[] =>
  snap.docs.map((d) => ({ id: d.id, ...(d.data() as HotelDoc) })).sort(compareHotels);

export async function listHotels(): Promise<HotelRow[]> {
  return rowsOf(await all().get());
}

/** What the log keeps of a hotel: its fields, without the timestamps. */
const loggable = (h: Partial<HotelDoc>) => ({
  name: h.name ?? '',
  url: h.url ?? '',
  address: h.address ?? '',
  rate: h.rate ?? '',
  bookBy: h.bookBy ?? '',
  note: h.note ?? '',
  visible: h.visible === true,
});

export type SaveResult =
  | { ok: true; id: string; name: string }
  | { ok: false; error: string; fieldErrors?: Partial<Record<keyof HotelInput, string>> };

const GONE = 'That hotel has been removed. Go back to the list.';
const STALE =
  'This hotel was changed since you opened it, so nothing was saved. Go back to the list to see the changes, then make yours again.';

/**
 * Which save of a hotel this is: its `updatedAt` to the nanosecond, or '' for a
 * hotel written without one. An edit form carries the value it was opened at,
 * and a save against an older one is refused (T614), so a form left open in
 * another tab cannot undo a later edit, or put a hidden hotel back on show.
 */
export function hotelVersion(h: Partial<HotelDoc>): string {
  const t = h.updatedAt as { seconds?: number; nanoseconds?: number } | undefined;
  return typeof t?.seconds === 'number' ? `${t.seconds}.${t.nanoseconds ?? 0}` : '';
}

/** Create (no `id`) or edit a hotel. A new one goes to the end of the list. */
export async function saveHotel(
  actor: Actor,
  id: string,
  raw: HotelInput,
  visible: boolean,
  /** For an edit: `hotelVersion()` when the form was opened. Ignored when adding. */
  version = '',
): Promise<SaveResult> {
  const { hotel, errors } = checkHotel(raw);
  if (Object.keys(errors).length > 0) {
    return { ok: false, error: 'Some fields need attention.', fieldErrors: errors };
  }

  const target = id ? ref(id) : db().collection(COLLECTIONS.hotels).doc();
  const outcome = await db().runTransaction(async (tx) => {
    const list = rowsOf(await tx.get(all()));
    const existing = list.find((h) => h.id === id);
    if (id && !existing) return { gone: true } as const;
    if (existing && hotelVersion(existing) !== version) return { stale: true } as const;
    // Blank means blank: under merge an omitted key would keep the old value.
    const optional = (v: string) => v || FieldValue.delete();
    tx.set(
      target,
      {
        eventId: EVENT_ID,
        name: hotel.name,
        url: hotel.url,
        address: optional(hotel.address),
        rate: optional(hotel.rate),
        bookBy: optional(hotel.bookBy),
        note: optional(hotel.note),
        visible,
        ...(existing
          ? {}
          : {
              order: Math.max(-1, ...list.map((h) => h.order ?? 0)) + 1,
              createdAt: FieldValue.serverTimestamp(),
            }),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    return { before: existing ?? {} };
  });
  if ('gone' in outcome) return { ok: false, error: GONE };
  if ('stale' in outcome) return { ok: false, error: STALE };
  const before = outcome.before;

  const changed = diff(id ? loggable(before) : {}, loggable({ ...hotel, visible }));
  await appendAudit({
    actor,
    action: id ? 'hotel.update' : 'hotel.create',
    targetPath: `${COLLECTIONS.hotels}/${target.id}`,
    targetId: target.id,
    before: changed.before,
    after: changed.after,
  });
  return { ok: true, id: target.id, name: hotel.name };
}

/** Show or hide one hotel. Refuses to show one whose link would not open. */
export async function setHotelVisible(actor: Actor, id: string, visible: boolean): Promise<SaveResult> {
  const result = await db().runTransaction(async (tx) => {
    const h = (await tx.get(ref(id))).data() as HotelDoc | undefined;
    if (!h || h.eventId !== EVENT_ID) return { error: GONE };
    if (visible && !hotelUrl(h.url)) return { error: 'Its booking link is not a full https:// address. Edit it first.' };
    tx.update(ref(id), { visible, updatedAt: FieldValue.serverTimestamp() });
    return { hotel: h };
  });
  if (!result.hotel) return { ok: false, error: result.error };
  await appendAudit({
    actor,
    action: 'hotel.update',
    targetPath: `${COLLECTIONS.hotels}/${id}`,
    targetId: id,
    before: { visible: result.hotel.visible === true },
    after: { visible },
  });
  return { ok: true, id, name: result.hotel.name };
}

/** Move one hotel a place up or down. At the end of the list it stays put. */
export async function moveHotel(actor: Actor, id: string, move: HotelMove): Promise<SaveResult> {
  const result = await db().runTransaction(async (tx) => {
    const list = rowsOf(await tx.get(all()));
    const from = list.findIndex((h) => h.id === id);
    if (from < 0) return null;
    const to = Math.min(list.length - 1, Math.max(0, from + (move === 'up' ? -1 : 1)));
    const next = [...list];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved!);
    next.forEach((h, order) => {
      if (h.order !== order) tx.update(ref(h.id), { order, updatedAt: FieldValue.serverTimestamp() });
    });
    return { name: moved!.name, from, to };
  });
  if (!result) return { ok: false, error: GONE };
  if (result.from !== result.to) {
    await appendAudit({
      actor,
      action: 'hotel.reorder',
      targetPath: `${COLLECTIONS.hotels}/${id}`,
      targetId: id,
      before: { place: result.from + 1 },
      after: { place: result.to + 1 },
    });
  }
  return { ok: true, id, name: result.name };
}

/** Delete a hotel. The log keeps what it said. */
export async function removeHotel(actor: Actor, id: string): Promise<SaveResult> {
  const gone = await db().runTransaction(async (tx) => {
    const h = (await tx.get(ref(id))).data() as HotelDoc | undefined;
    if (!h || h.eventId !== EVENT_ID) return null;
    tx.delete(ref(id));
    return h;
  });
  if (!gone) return { ok: false, error: GONE };
  await appendAudit({
    actor,
    action: 'hotel.remove',
    targetPath: `${COLLECTIONS.hotels}/${id}`,
    targetId: id,
    before: loggable(gone),
    after: {},
  });
  return { ok: true, id, name: gone.name };
}
