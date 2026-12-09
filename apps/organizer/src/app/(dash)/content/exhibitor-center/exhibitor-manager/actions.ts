'use server';

import { revalidatePath } from 'next/cache';
import { FieldValue } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID } from '@kgc/shared';
import { appendAudit } from '@/lib/audit';
import { syncAllExhibitorListings, syncExhibitorListingQuietly } from '@/lib/exhibitor-listing';
import { requireOrganizer } from '@/lib/auth';
import { getExhibitor } from '@/lib/exhibitors';
import type { FormState } from '../../../form';
import { revokeLeadLinks, sendLeadLink } from '@/lib/exhibitor-leads';
import { db } from '@/lib/firestore';
import { recordError } from '@/lib/errors';
import { removeImage, uploadImage, UploadRejected, UploadUnavailable } from '@/lib/uploads';
import { normaliseWebsite } from '../../sponsor-center/sponsor-manager/sponsor-fields';

export interface ExhibitorState {
  ok?: boolean;
  message?: string;
  error?: string;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ROUTE = '/content/exhibitor-center/exhibitor-manager';

/**
 * `exhibitors/{id}/logo.{ext}` — the same shape `uploads.ts` documents for
 * sponsors and speakers, so a bucket listing reads as the data model rather
 * than as a pile of hashes, and so a deleted exhibitor's assets can be found.
 */
function logoTarget(docId: string) {
  return { folder: `${COLLECTIONS.exhibitors}/${docId}`, name: 'logo' };
}

/** URL-safe and readable, so a Firestore path is legible in the console. */
function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 48);
}

export async function saveExhibitorAction(
  _prev: ExhibitorState,
  formData: FormData,
): Promise<ExhibitorState> {
  const actor = await requireOrganizer();

  const id = String(formData.get('id') ?? '').trim();
  const name = String(formData.get('name') ?? '').trim();
  const boothNumber = String(formData.get('boothNumber') ?? '').trim();
  const contactName = String(formData.get('contactName') ?? '').trim();
  const contactEmail = String(formData.get('contactEmail') ?? '').trim();
  // Same check as sponsors (T263): it becomes an href on www /exhibitors, so only http and https.
  const website = normaliseWebsite(String(formData.get('website') ?? ''));
  const description = String(formData.get('description') ?? '').trim();
  const status = String(formData.get('status') ?? 'provisional');
  const passesRaw = String(formData.get('passesAllocated') ?? '').trim();

  if (name.length < 2) return { error: 'Enter the exhibiting company’s name.' };
  if (contactEmail && !EMAIL.test(contactEmail)) {
    return { error: 'That contact email is not valid.' };
  }
  if (!['confirmed', 'provisional', 'cancelled'].includes(status)) {
    return { error: 'Choose a status.' };
  }
  if (website === null) return { error: 'That is not a web address. Use something like https://example.com.' };

  const passesAllocated = passesRaw === '' ? undefined : Number(passesRaw);
  if (passesAllocated !== undefined && (!Number.isInteger(passesAllocated) || passesAllocated < 0)) {
    return { error: 'Staff passes must be a whole number, or blank if the package does not say.' };
  }

  const docId = id || slugify(name);
  if (!docId) return { error: 'That name has no letters or numbers. Use some.' };

  const existing = id ? await getExhibitor(id) : null;
  if (!id) {
    const clash = await getExhibitor(docId);
    if (clash) return { error: `An exhibitor called “${clash.name}” is already on the list. Edit that one instead of adding a second.` };
  }

  /**
   * The file is resolved before the document is written, not after.
   *
   * A save that succeeded and an upload that then failed would leave the
   * organizer looking at a saved exhibitor with no logo and an error message,
   * with no way to tell which half landed. Doing the fallible part first means
   * a failure here is simply a save that did not happen.
   */
  let logoURL: string | FieldValue | undefined;
  const picked = formData.get('logo');
  const logoFile = picked instanceof File && picked.size > 0 ? picked : null;
  const clearLogo = String(formData.get('logoRemoved') ?? '') === '1' && !logoFile;

  try {
    if (logoFile) {
      logoURL = (await uploadImage(logoFile, logoTarget(docId))).url;
    } else if (clearLogo) {
      await removeImage(logoTarget(docId));
      // `undefined` would be dropped by `ignoreUndefinedProperties` and the old
      // logo would survive the save that was meant to remove it.
      logoURL = FieldValue.delete();
    }
  } catch (err) {
    if (err instanceof UploadRejected || err instanceof UploadUnavailable) {
      recordError('exhibitor.logo', err);
      return { error: err.message };
    }
    recordError('exhibitor.logo', err);
    return { error: err instanceof Error ? err.message : 'Could not store that image.' };
  }

  try {
    const ref = db().collection(COLLECTIONS.exhibitors).doc(docId);
    await ref.set(
      {
        eventId: EVENT_ID,
        name,
        ...(logoURL === undefined ? {} : { logoURL }),
        /**
         * Emptied fields are deleted, not set to `undefined`.
         *
         * The store runs with `ignoreUndefinedProperties`, and this is a
         * `{ merge: true }` write. So `x || undefined` on a cleared field
         * writes *nothing at all* — the old value survives and the action
         * reports "Saved". An organizer who deletes a wrong contact email and
         * is told it saved still has the wrong contact email.
         */
        boothNumber: boothNumber || FieldValue.delete(),
        contactName: contactName || FieldValue.delete(),
        contactEmail: contactEmail || FieldValue.delete(),
        website: website || FieldValue.delete(),
        description: description || FieldValue.delete(),
        status,
        passesAllocated,
        /**
         * Never written on an update. `passesUsed` counts badges actually
         * claimed at the desk; resetting it while editing a booth number would
         * hand out a second set of passes to a company that already has them.
         */
        ...(existing ? {} : { passesUsed: 0 }),
        ...(existing ? {} : { createdAt: new Date() }),
        updatedAt: new Date(),
      },
      { merge: true },
    );

    await appendAudit({
      actor,
      action: existing ? 'exhibitor.update' : 'exhibitor.create',
      targetPath: `${COLLECTIONS.exhibitors}/${docId}`,
      targetId: docId,
      before: existing
        ? {
            name: existing.name,
            boothNumber: existing.boothNumber,
            status: existing.status,
            logoURL: existing.logoURL ?? null,
          }
        : {},
      after: {
        name,
        boothNumber,
        status,
        passesAllocated,
        // Only when it moved — an audit row claiming a logo changed on every
        // description edit makes the trail useless for the one time it matters.
        ...(typeof logoURL === 'string' ? { logoURL } : clearLogo ? { logoURL: null } : {}),
      },
    });

    // The app's Sponsors list reads the projection (T523): written here rather
    // than left to the undeployed trigger.
    await syncExhibitorListingQuietly(docId);

    revalidatePath(ROUTE);
    return {
      ok: true,
      message: existing ? `Saved ${name}.` : `Added ${name}.`,
    };
  } catch (err) {
    recordError('exhibitor.save', err);
    return { error: err instanceof Error ? err.message : 'Could not save the exhibitor.' };
  }
}

/**
 * Cancel or reinstate. There is no delete.
 *
 * Staff passes, lead scans and any exhibitor ticket order reference an
 * exhibitor by id. Deleting one turns each of those into a dangling pointer,
 * and the symptom appears weeks later as a badge that resolves to nothing.
 * Cancelling keeps the record and answers the question at the desk.
 */
export async function setExhibitorStatusAction(formData: FormData): Promise<void> {
  const actor = await requireOrganizer();
  const id = String(formData.get('id') ?? '').trim();
  const status = String(formData.get('status') ?? '');
  if (!id || !['confirmed', 'provisional', 'cancelled'].includes(status)) return;

  try {
    const existing = await getExhibitor(id);
    if (!existing) return;
    /*
     * Reinstate puts back what it was (T262). It used to come back as
     * provisional, so cancelling a confirmed, paying exhibitor by mistake and
     * undoing it quietly downgraded them.
     */
    const prior = (existing as { statusBeforeCancel?: string }).statusBeforeCancel;
    const next =
      existing.status === 'cancelled' && status !== 'cancelled' && prior && prior !== 'cancelled' ? prior : status;
    await db()
      .collection(COLLECTIONS.exhibitors)
      .doc(id)
      .update({
        status: next,
        statusBeforeCancel: next === 'cancelled' ? existing.status : FieldValue.delete(),
        updatedAt: new Date(),
      });
    await appendAudit({
      actor,
      action: 'exhibitor.update',
      targetPath: `${COLLECTIONS.exhibitors}/${id}`,
      targetId: id,
      before: { status: existing.status },
      after: { status: next },
    });
  } catch (err) {
    recordError('exhibitor.setStatus', err);
  }
  await syncExhibitorListingQuietly(id);
  revalidatePath(ROUTE);
}

/**
 * "Publish to the app": brings every `exhibitorListings` document in line with
 * the exhibitor records and the floor plan (T523). The one-off catch-up for
 * exhibitors saved before the dashboard wrote the projection itself.
 */
export async function syncExhibitorListingsAction(_prev: FormState, _fd: FormData): Promise<FormState> {
  await requireOrganizer();
  try {
    const r = await syncAllExhibitorListings();
    revalidatePath(ROUTE);
    return {
      ok: true,
      message: `Done. ${r.published} updated in the app, ${r.removed} taken off (not confirmed), ${r.unchanged} already right.`,
    };
  } catch (err) {
    recordError('exhibitorListing.syncAll', err);
    return { error: err instanceof Error ? err.message : 'Could not publish the exhibitors.' };
  }
}

// ---------------------------------------------------------------------------
// Lead capture links
//
// Exhibitors have no login here and are not getting one in this pass — see the
// note on the screen. What they get is the same signed capability link the
// speaker portal uses, opening one page that scans badges and lists the leads
// that stand has taken. These two actions are the organizer's whole half of it:
// send a link, and stop every link.
// ---------------------------------------------------------------------------

export async function sendLeadLinkAction(
  _prev: ExhibitorState,
  formData: FormData,
): Promise<ExhibitorState> {
  const actor = await requireOrganizer();

  const exhibitorId = String(formData.get('exhibitorId') ?? '').trim();
  const note = String(formData.get('note') ?? '').trim();
  if (!exhibitorId) return { error: 'Choose which stand to send it to.' };

  const result = await sendLeadLink({ exhibitorId, note, actor });
  revalidatePath(ROUTE);
  return result.ok ? { ok: true, message: result.message } : { error: result.error };
}

export async function revokeLeadLinkAction(
  _prev: ExhibitorState,
  formData: FormData,
): Promise<ExhibitorState> {
  const actor = await requireOrganizer();

  const exhibitorId = String(formData.get('exhibitorId') ?? '').trim();
  if (!exhibitorId) return { error: 'Choose a stand.' };

  const result = await revokeLeadLinks({ exhibitorId, actor });
  revalidatePath(ROUTE);
  return result.ok ? { ok: true, message: result.message } : { error: result.error };
}
