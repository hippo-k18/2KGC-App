'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { COLLECTIONS } from '@kgc/shared';
import { requireOrganizer } from '@/lib/auth';
import { listSponsors } from '@/lib/data';
import { recordError } from '@/lib/errors';
import {
  BannerRefused,
  deleteBanner,
  getBanner,
  listBanners,
  newBannerId,
  saveBanner,
  setBannerActive,
} from '@/lib/sponsor-banners';
import { clashMessage, formGetter, parseBannerForm } from '@/lib/sponsor-banners-core';
import { copyStoredImage, removeImage, uploadImage, UploadRejected, UploadUnavailable } from '@/lib/uploads';
import type { FormState } from '../../../form';

/**
 * Advanced Banners' writes (T566). Gated by `requireOrganizer()`, which lets
 * the `sponsorManager` role in too: this screen is inside the Sponsor Center,
 * the one branch that role opens (`team-core.ts`).
 */

const ROUTE = '/content/sponsor-center/advanced-banners';

/** `sponsors/{sponsorId}/banner-{bannerId}.{ext}`, beside the sponsor's logo. */
function artworkTarget(sponsorId: string, bannerId: string) {
  return { folder: `${COLLECTIONS.sponsors}/${sponsorId}`, name: `banner-${bannerId}` };
}

async function sponsorNames() {
  const sponsors = await listSponsors({ includeArchived: true });
  const names = new Map(sponsors.map((s) => [s.id, s.name]));
  return {
    sponsors,
    name: (id: string) => names.get(id) ?? id,
  };
}

export async function saveBannerAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await requireOrganizer();
  const { sponsors, name } = await sponsorNames();
  const choosable = new Set(sponsors.filter((s) => !s.archived).map((s) => s.id));

  const editingId = String(formData.get('id') ?? '').trim();
  const existing = editingId ? await getBanner(editingId) : null;
  if (editingId && !existing) return { error: 'That banner is gone. Reload the page.' };
  // An archived sponsor's own banner can still be edited (to pause it, say).
  if (existing) choosable.add(existing.sponsorId);

  const { input, fieldErrors } = parseBannerForm(formGetter(formData), choosable);
  const picked = formData.get('artwork');
  const file = picked instanceof File && picked.size > 0 ? picked : null;
  if (!existing && !file) fieldErrors.artwork = 'Add the banner artwork.';
  if (Object.keys(fieldErrors).length) return { error: 'Some fields need attention.', fieldErrors };

  const id = existing?.id ?? newBannerId();

  // Checked again inside the save's transaction; this saves an upload.
  const clash = clashMessage(await listBanners(), { id, ...input }, name);
  if (clash) return { error: clash, fieldErrors: { placements: clash } };

  let imageURL: string | undefined;
  try {
    if (file) {
      imageURL = (await uploadImage(file, artworkTarget(input.sponsorId, id))).url;
    } else if (existing && existing.sponsorId !== input.sponsorId) {
      // Moved to another sponsor: the artwork moves to their folder with it.
      const copied = await copyStoredImage(artworkTarget(existing.sponsorId, id), artworkTarget(input.sponsorId, id));
      if (copied) imageURL = copied.url;
    }
  } catch (err) {
    recordError('sponsorBanner.artwork', err);
    if (err instanceof UploadRejected || err instanceof UploadUnavailable) {
      return { error: err.message, fieldErrors: { artwork: err.message } };
    }
    return { error: 'Could not store that image.' };
  }

  try {
    const { created } = await saveBanner(actor, id, { ...input, ...(imageURL ? { imageURL } : {}) }, name);
    if (existing && existing.sponsorId !== input.sponsorId) {
      await removeImage(artworkTarget(existing.sponsorId, id)).catch((err) => recordError('sponsorBanner.moveArtwork', err));
    }
    revalidatePath(ROUTE);
    return { ok: true, message: created ? 'Banner added.' : 'Banner saved.' };
  } catch (err) {
    // A new banner that was refused leaves no file behind.
    if (!existing && imageURL) await removeImage(artworkTarget(input.sponsorId, id)).catch(() => undefined);
    if (err instanceof BannerRefused) return { error: err.message };
    recordError('sponsorBanner.save', err);
    return { error: 'Could not save the banner. Try again.' };
  }
}

function back(params: Record<string, string>): never {
  redirect(`${ROUTE}?${new URLSearchParams(params).toString()}`);
}

export async function toggleBannerAction(formData: FormData): Promise<void> {
  const actor = await requireOrganizer();
  const id = String(formData.get('id') ?? '');
  const active = String(formData.get('active') ?? '') === '1';
  const { name } = await sponsorNames();
  let error: string | undefined;
  try {
    await setBannerActive(actor, id, active, name);
  } catch (err) {
    if (err instanceof BannerRefused) error = err.message;
    else {
      recordError('sponsorBanner.toggle', err);
      error = 'Could not change the banner. Try again.';
    }
  }
  revalidatePath(ROUTE);
  back(error ? { error } : { done: active ? 'resumed' : 'paused' });
}

export async function deleteBannerAction(formData: FormData): Promise<void> {
  const actor = await requireOrganizer();
  const id = String(formData.get('id') ?? '');
  const { name } = await sponsorNames();
  let error: string | undefined;
  try {
    const gone = await deleteBanner(actor, id, name);
    if (gone) {
      await removeImage(artworkTarget(gone.sponsorId, id)).catch((err) => recordError('sponsorBanner.removeArtwork', err));
    }
  } catch (err) {
    recordError('sponsorBanner.delete', err);
    error = 'Could not delete the banner. Try again.';
  }
  revalidatePath(ROUTE);
  back(error ? { error } : { done: 'deleted' });
}
