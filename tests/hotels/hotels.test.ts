import { beforeEach, describe, expect, it } from 'vitest';
import { COLLECTIONS, EVENT_ID, type HotelInput } from '@kgc/shared';
import { db } from '@/lib/firestore';
import { hotelVersion, listHotels, moveHotel, removeHotel, saveHotel, setHotelVisible } from '@/lib/hotels';
import { HOTEL_LINKS, copyHotelLinks, hotelFromDocument } from '../../scripts/src/lib/hotel-links';

const actor = { email: 'owner@example.com' } as Parameters<typeof saveHotel>[0];
const input = (name: string, over: Partial<HotelInput> = {}): HotelInput => ({
  name, url: `https://example.com/${name}`, address: '', rate: '', bookBy: '', note: '', ...over,
});
const add = async (name: string, over: Partial<HotelInput> = {}, visible = true) => {
  const r = await saveHotel(actor, '', input(name, over), visible);
  if (!r.ok) throw new Error(r.error);
  return r.id;
};
const versionOf = async (id: string) => hotelVersion((await listHotels()).find((h) => h.id === id)!);
const names = async () => (await listHotels()).map((h) => h.name);
const audit = async () => (await db().collection(COLLECTIONS.auditLog).get()).docs.map((d) => d.data());

beforeEach(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Run with npm run test:hotels');
  for (const c of [COLLECTIONS.hotels, COLLECTIONS.documents, COLLECTIONS.auditLog]) {
    for (const d of (await db().collection(c).get()).docs) await d.ref.delete();
  }
});

describe('editing hotels', () => {
  it('adds to the end, and logs who did it', async () => {
    await add('One');
    await add('Two', { bookBy: '2027-04-01' }, false);
    const list = await listHotels();
    expect(list.map((h) => [h.name, h.order, h.visible])).toEqual([['One', 0, true], ['Two', 1, false]]);
    expect(list[0]).not.toHaveProperty('rate');
    expect((await audit()).map((a) => a.action)).toEqual(['hotel.create', 'hotel.create']);
  });

  it('clears an optional field, and keeps the place in the list', async () => {
    await add('One');
    const id = await add('Two', { rate: '$1', note: 'n', address: 'a', bookBy: '2027-04-01' });
    expect((await saveHotel(actor, id, input('Two'), true, await versionOf(id))).ok).toBe(true);
    const two = (await listHotels())[1]!;
    for (const key of ['rate', 'note', 'address', 'bookBy']) expect(two).not.toHaveProperty(key);
    expect(two.order).toBe(1);
  });

  it('refuses a link that is not https, and writes nothing', async () => {
    const r = await saveHotel(actor, '', input('One', { url: 'http://example.com' }), true);
    expect(r).toMatchObject({ ok: false, fieldErrors: { url: expect.any(String) } });
    expect(await listHotels()).toEqual([]);
  });

  it('moves, stops at both ends, and repairs two hotels sharing a place', async () => {
    const a = await add('Hotel A');
    const b = await add('Hotel B');
    const c = await add('Hotel C');
    await db().collection(COLLECTIONS.hotels).doc(b).update({ order: 0 });
    await moveHotel(actor, c, 'up');
    expect(await names()).toEqual(['Hotel A', 'Hotel C', 'Hotel B']);
    await moveHotel(actor, a, 'up');
    await moveHotel(actor, b, 'down');
    expect(await names()).toEqual(['Hotel A', 'Hotel C', 'Hotel B']);
    expect((await listHotels()).map((h) => h.order)).toEqual([0, 1, 2]);
    await moveHotel(actor, a, 'down');
    expect(await names()).toEqual(['Hotel C', 'Hotel A', 'Hotel B']);
  });

  it('hides, shows, and will not show a broken link', async () => {
    const id = await add('One');
    await setHotelVisible(actor, id, false);
    expect((await listHotels())[0]!.visible).toBe(false);
    await db().collection(COLLECTIONS.hotels).doc(id).update({ url: 'nope' });
    expect((await setHotelVisible(actor, id, true)).ok).toBe(false);
    expect((await listHotels())[0]!.visible).toBe(false);
  });

  it('refuses a save from a form opened before a later change (T614)', async () => {
    const id = await add('One');
    const opened = await versionOf(id);
    // Somebody else hides it, then the old form is saved with a new rate.
    await setHotelVisible(actor, id, false);
    const r = await saveHotel(actor, id, input('One', { rate: '$1' }), true, opened);
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('changed since you opened it') });
    expect((await listHotels())[0]).toMatchObject({ visible: false });
    expect((await listHotels())[0]).not.toHaveProperty('rate');
    // And a second stale save from another tab, after a good one.
    const fresh = await versionOf(id);
    expect((await saveHotel(actor, id, input('One', { rate: '$2' }), false, fresh)).ok).toBe(true);
    expect((await saveHotel(actor, id, input('One', { note: 'x' }), false, fresh)).ok).toBe(false);
    expect((await listHotels())[0]).toMatchObject({ rate: '$2' });
    expect((await listHotels())[0]).not.toHaveProperty('note');
    expect((await audit()).filter((a) => a.action === 'hotel.update')).toHaveLength(2);
  });

  it('removes, keeps the record in the log, and an open tab cannot bring it back', async () => {
    const id = await add('One', { note: 'keep me' });
    expect((await removeHotel(actor, id)).ok).toBe(true);
    expect((await audit()).find((a) => a.action === 'hotel.remove')!.before).toMatchObject({ name: 'One', note: 'keep me' });
    expect((await saveHotel(actor, id, input('One'), true)).ok).toBe(false);
    expect((await removeHotel(actor, id)).ok).toBe(false);
    expect(await listHotels()).toEqual([]);
  });
});

describe('copying the three Link documents', () => {
  const seed = async (count = 3) => {
    const about = ['25 West 38th Street. KGC group rate for stays between May 2 and 8, 2027.', undefined, 'Near the park.'];
    for (const [i, l] of HOTEL_LINKS.slice(0, count).entries()) {
      await db().collection(COLLECTIONS.documents).doc(`d${i}`).set({
        eventId: EVENT_ID, ...l, ...(about[i] ? { description: about[i] } : {}),
        kind: 'link', status: 'published', visibleToTicketTypes: [], order: i,
      });
    }
    await db().collection(COLLECTIONS.documents).doc('other').set({
      eventId: EVENT_ID, title: 'Map', url: 'https://example.com/map', kind: 'link', status: 'published', visibleToTicketTypes: [], order: 9,
    });
  };
  const documents = async () => (await db().collection(COLLECTIONS.documents).get()).docs.map((d) => [d.id, d.data(), d.updateTime.toMillis()]);

  it('writes nothing on a dry run', async () => {
    await seed();
    expect((await copyHotelLinks(db(), { apply: false })).problems).toEqual([]);
    expect(await listHotels()).toEqual([]);
  });

  it('copies the three in order, leaves the documents alone, and refuses a second run', async () => {
    await seed();
    const before = await documents();
    expect((await copyHotelLinks(db(), { apply: true })).created).toEqual(['d0', 'd1', 'd2']);
    expect(await names()).toEqual(['Hotel Hendricks', 'Best Western Premier Herald Square', 'Holiday Inn Express Manhattan Times Square South']);
    await saveHotel(actor, 'd0', input('Renamed'), false, await versionOf('d0'));
    for (const apply of [false, true]) {
      const again = await copyHotelLinks(db(), { apply });
      expect(again.created).toEqual([]);
      expect(again.problems).toEqual([expect.stringContaining('already has 3 hotels')]);
    }
    expect((await listHotels())[0]).toMatchObject({ name: 'Renamed', visible: false });
    expect(await documents()).toEqual(before);
  });

  it('will not bring back a removed hotel (T614)', async () => {
    await seed();
    await copyHotelLinks(db(), { apply: true });
    await removeHotel(actor, 'd1');
    const r = await copyHotelLinks(db(), { apply: true });
    expect(r.problems).toEqual([expect.stringContaining('could bring back a hotel that was removed')]);
    expect((await listHotels()).map((h) => h.id)).toEqual(['d0', 'd2']);
  });

  it('refuses when somebody added a hotel on the dashboard first', async () => {
    await seed();
    await add('Hand added');
    expect((await copyHotelLinks(db(), { apply: true })).problems).toEqual([expect.stringContaining('already has 1 hotel,')]);
    expect(await names()).toEqual(['Hand added']);
  });

  it('writes nothing at all when one is missing', async () => {
    await seed(2);
    const r = await copyHotelLinks(db(), { apply: true });
    expect(r.problems).toHaveLength(1);
    expect(await listHotels()).toEqual([]);
  });

  it('uses only the words the document has', () => {
    const d = { title: 'Hotel X: KGC group rate', url: 'https://example.com' };
    expect(hotelFromDocument({ ...d, description: '50 West 36th Street. KGC group rate, breakfast included.' })).toMatchObject({
      name: 'Hotel X', address: '50 West 36th Street', rate: 'KGC group rate, breakfast included', bookBy: '', note: '',
    });
    expect(hotelFromDocument(d)).toMatchObject({ address: '', rate: '' });
    expect(hotelFromDocument({ ...d, description: 'Near the park.' })).toMatchObject({ address: '', rate: 'Near the park' });
  });
});
