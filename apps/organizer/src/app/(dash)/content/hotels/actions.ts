'use server';

import { revalidatePath } from 'next/cache';
import { requireOrganizer } from '@/lib/auth';
import { recordError } from '@/lib/errors';
import { moveHotel, removeHotel, saveHotel, setHotelVisible, type SaveResult } from '@/lib/hotels';
import type { FormState } from '../../form';

const PATH = '/content/hotels';
const text = (f: FormData, name: string) => String(f.get(name) ?? '');

export async function saveHotelAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await requireOrganizer();
  const visible = formData.get('visible') === 'on';
  try {
    const r = await saveHotel(
      actor,
      text(formData, 'id').trim(),
      {
        name: text(formData, 'name'),
        url: text(formData, 'url'),
        address: text(formData, 'address'),
        rate: text(formData, 'rate'),
        bookBy: text(formData, 'bookBy'),
        note: text(formData, 'note'),
      },
      visible,
      text(formData, 'version'),
    );
    if (!r.ok) return { error: r.error, fieldErrors: r.fieldErrors };
    revalidatePath(PATH);
    return {
      ok: true,
      message: visible
        ? `Saved. “${r.name}” shows on the website within a minute, and in the app.`
        : `Saved “${r.name}”. It is hidden, so only organizers can see it.`,
    };
  } catch (err) {
    recordError('hotel.save', err);
    return { error: 'Could not save the hotel. Try again.' };
  }
}

/** The list's row buttons: `op` says which one was pressed. */
export async function hotelRowAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await requireOrganizer();
  const id = text(formData, 'id').trim();
  const op = text(formData, 'op');
  if (!id) return { error: 'Pick a hotel first.' };
  try {
    let r: SaveResult;
    let done: string;
    if (op === 'up' || op === 'down') [r, done] = [await moveHotel(actor, id, op), 'Moved'];
    else if (op === 'show' || op === 'hide')
      [r, done] = [await setHotelVisible(actor, id, op === 'show'), op === 'show' ? 'Showed' : 'Hid'];
    else if (op === 'remove') [r, done] = [await removeHotel(actor, id), 'Removed'];
    else return { error: 'That button did nothing. Reload the page.' };
    revalidatePath(PATH);
    return r.ok ? { ok: true, message: `${done} “${r.name}”.` } : { error: r.error };
  } catch (err) {
    recordError(`hotel.${op}`, err);
    return { error: 'Could not change the hotel. Try again.' };
  }
}
