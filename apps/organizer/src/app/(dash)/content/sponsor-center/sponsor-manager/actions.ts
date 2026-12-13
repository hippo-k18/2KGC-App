'use server';

import { revalidatePath } from 'next/cache';
import { FieldValue } from 'firebase-admin/firestore';
import {
  COLLECTIONS,
  EVENT_ID,
  MAX_SPONSOR_DESCRIPTION,
  checkSponsorRequests,
  parseLinkLines,
  parseStaffLines,
  staffEmailsOf,
} from '@kgc/shared';
import { appendAudit } from '@/lib/audit';
import { requireOrganizer } from '@/lib/auth';
import { getSponsor } from '@/lib/data';
import { getSponsorContacts, saveSponsorContacts } from '@/lib/sponsor-admin';
import { staffAppAccess } from '@/lib/sponsor-leads';
import { staffScanSentence } from '@/lib/sponsor-leads-core';
import { sponsorTiers } from '@/lib/event';
import { db } from '@/lib/firestore';
import { recordError } from '@/lib/errors';
import { removeImage, uploadImage, UploadRejected, UploadUnavailable } from '@/lib/uploads';
import type { FormState } from '../../../form';
import { commitSponsorImport, previewSponsorCsv, type SponsorImportOutcome } from './import';
import { EMAIL, normaliseWebsite, parseOffers, sponsorSlug } from './sponsor-fields';

/**
 * Writing a sponsor.
 *
 * Modelled on `exhibitor-manager/actions.ts`, which is the worked example for
 * audit trail, validation, id collision and no-delete. The differences are the
 * ones the data model forces, and they are worth naming:
 *
 * - **`tier` is the field with a contract behind it.** It is the id of one
 *   entry in the saved tier list (Sponsor Tiering), and it decides logo size on
 *   the public site and position in the app's directory. So it is a `<select>`
 *   over that list and it is re-checked here, because a tier that is not in the
 *   list sorts to the end of every one of those three surfaces.
 *
 * ── There is no delete; there is archive (T523) ──────────────────────────────
 *
 * No delete, for the house reason: `sponsors/{id}/leads` is keyed by sponsor id
 * and the public site keys its self-hosted logo files by name, so removing the
 * document turns both into dangling pointers weeks after anyone would connect
 * the two. Archive (`archivedAt`, `area-actions.ts`) takes a sponsor off the
 * app and the website instead, because both readers now filter through
 * `isSponsorListed()` in `@kgc/shared`; "Show in the app and on the website"
 * on this form is the lighter `hidden` flag.
 */

const ROUTE = '/content/sponsor-center/sponsor-manager';

/**
 * `sponsors/{sponsorId}/logo.{ext}` — the convention `docs/storage-uploads.md`
 * fixes for all three image-bearing entities, so a bucket listing reads as the
 * data model.
 */
function logoTarget(docId: string) {
  return { folder: `${COLLECTIONS.sponsors}/${docId}`, name: 'logo' };
}

export async function saveSponsorAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await requireOrganizer();

  const id = String(formData.get('id') ?? '').trim();
  const name = String(formData.get('name') ?? '').trim();
  const tier = String(formData.get('tier') ?? '').trim();
  const websiteRaw = String(formData.get('website') ?? '');
  const description = String(formData.get('description') ?? '').trim();
  const boothLocation = String(formData.get('boothLocation') ?? '').trim();
  const contactName = String(formData.get('contactName') ?? '').trim();
  const contactEmail = String(formData.get('contactEmail') ?? '').trim();
  const offersRaw = String(formData.get('offers') ?? '');
  // T523. The form always posts these three, so their absence means an older
  // form (the CSV importer's path never comes through here).
  const exhibitor = formData.get('exhibitor') === 'on';
  const shown = formData.get('shown') === 'on';
  const { links, error: linksError } = parseLinkLines(String(formData.get('links') ?? ''));
  const staffPosted = formData.has('staff');
  const { staff, error: staffError } = parseStaffLines(String(formData.get('staff') ?? ''));
  // T551: what only the onboarding form used to collect, now typed in by staff.
  // Checked by the same helper the onboarding form uses.
  const requestsPosted = formData.has('boothNeeds') || formData.has('sessionTitle');
  const requests = checkSponsorRequests({
    boothNeeds: String(formData.get('boothNeeds') ?? ''),
    sessionTitle: String(formData.get('sessionTitle') ?? ''),
  });

  const fieldErrors: Record<string, string> = {};

  if (name.length < 2) fieldErrors.name = 'Enter the sponsoring company’s name.';
  if (name.length > 120) fieldErrors.name = 'Keep the company name under 120 characters.';
  if (description.length > MAX_SPONSOR_DESCRIPTION) {
    fieldErrors.description = `Keep the description under ${MAX_SPONSOR_DESCRIPTION} characters.`;
  }
  if (requests.fieldErrors.sessionTitle) fieldErrors.sessionTitle = requests.fieldErrors.sessionTitle;
  if (!(await sponsorTiers()).some((t) => t.id === tier)) {
    fieldErrors.tier = 'Choose a tier. This is what the sponsor bought, and it decides their logo size on the public site.';
  }
  if (contactEmail && !EMAIL.test(contactEmail)) {
    fieldErrors.contactEmail = 'That contact email is not valid.';
  }

  const website = normaliseWebsite(websiteRaw);
  if (website === null) {
    fieldErrors.website = 'That is not a web address. Use something like https://example.com.';
  }

  const { offers, error: offersError } = parseOffers(offersRaw);
  if (offersError) fieldErrors.offers = offersError;
  if (linksError) fieldErrors.links = linksError;
  if (staffError) fieldErrors.staff = staffError;

  if (Object.keys(fieldErrors).length > 0) {
    return { error: 'Some fields need attention.', fieldErrors };
  }

  const docId = id || sponsorSlug(name);
  if (!docId) {
    return { error: 'That name has no letters or numbers. Use some.', fieldErrors: { name: 'Use some letters or numbers.' } };
  }

  const existing = id ? await getSponsor(id) : null;
  if (!id) {
    const clash = await getSponsor(docId);
    if (clash) {
      return {
        error: `A sponsor called “${clash.name}” is already on the list. Edit that one instead of adding a second.`,
      };
    }
  }

  /**
   * The file is resolved before the document is written, not after.
   *
   * A save that succeeded and an upload that then failed would leave the
   * organizer looking at a saved sponsor with no logo and an error message,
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
    recordError('sponsor.logo', err);
    if (err instanceof UploadRejected || err instanceof UploadUnavailable) {
      return { error: err.message, fieldErrors: { logo: err.message } };
    }
    return { error: err instanceof Error ? err.message : 'Could not store that image.' };
  }

  try {
    const ref = db().collection(COLLECTIONS.sponsors).doc(docId);
    await ref.set(
      {
        eventId: EVENT_ID,
        name,
        tier,
        ...(logoURL === undefined ? {} : { logoURL }),
        /**
         * Emptied fields are deleted, not set to `undefined`.
         *
         * The store runs with `ignoreUndefinedProperties`, and this is a
         * `{ merge: true }` write. So `x || undefined` on a cleared field
         * writes *nothing at all* — the old value survives and the action
         * reports "Saved". A sponsor whose booth moved to "unassigned" would
         * still be printed at the old booth on every surface.
         */
        website: website || FieldValue.delete(),
        description: description || FieldValue.delete(),
        boothLocation: boothLocation || FieldValue.delete(),
        contactName: contactName || FieldValue.delete(),
        contactEmail: contactEmail || FieldValue.delete(),
        // Written unconditionally, including empty: clearing the box has to
        // clear the array, and `[]` is falsy-enough for every reader
        // (`s.offers?.length`) while still being a value Firestore stores.
        offers,
        // T523. Written every time, so unticking really unticks.
        exhibitor,
        hidden: shown ? FieldValue.delete() : true,
        links,
        ...(existing ? {} : { createdAt: new Date() }),
        updatedAt: new Date(),
      },
      { merge: true },
    );

    await appendAudit({
      actor,
      action: existing ? 'sponsor.update' : 'sponsor.create',
      targetPath: `${COLLECTIONS.sponsors}/${docId}`,
      targetId: docId,
      before: existing
        ? {
            name: existing.name,
            tier: existing.tier,
            boothLocation: existing.boothLocation ?? null,
            logoURL: existing.logoURL ?? null,
            exhibitor: existing.exhibitor ?? null,
            hidden: existing.hidden ?? false,
            links: existing.links ?? [],
          }
        : {},
      after: {
        name,
        tier,
        boothLocation: boothLocation || null,
        exhibitor,
        hidden: !shown,
        links,
        // Only when it moved — an audit row claiming a logo changed on every
        // description edit makes the trail useless for the one time it matters.
        ...(typeof logoURL === 'string' ? { logoURL } : clearLogo ? { logoURL: null } : {}),
      },
    });

    // T563: the sentence about who can scan leads, when there is staff to speak of.
    let scanNote = '';
    if (staffPosted || requestsPosted) {
      const savedStaff = staffPosted ? staff : ((await getSponsorContacts(docId))?.staff ?? []);
      const { claims } = await saveSponsorContacts(
        actor,
        docId,
        savedStaff,
        requestsPosted ? { boothNeeds: requests.boothNeeds, sessionTitle: requests.sessionTitle } : undefined,
      );
      const emails = staffEmailsOf(savedStaff);
      const access = emails.length ? await staffAppAccess(docId, emails) : null;
      if (access) scanNote = ` ${staffScanSentence(emails.map((e) => access[e] ?? 'none'))}`;
      if (claims.failed) {
        scanNote += ` App access could not be updated for ${claims.failed} ${claims.failed === 1 ? 'person' : 'people'}. It updates when they next sign in or open Me in the app.`;
      }
    }

    revalidatePath(ROUTE);
    revalidatePath('/content/sponsor-center/sponsor-tiering');
    revalidatePath('/content/sponsor-center/advanced-banners');
    revalidatePath('/content/sponsor-center/message-sponsors');

    return {
      ok: true,
      message: existing
        ? `Saved ${name}.${scanNote}`
        : shown
          ? `Added ${name}. They are on the public sponsor page and in the app now.`
          : `Added ${name}. Hidden for now: tick "Show in the app and on the website" when they are ready.`,
    };
  } catch (err) {
    recordError('sponsor.save', err);
    return { error: err instanceof Error ? err.message : 'Could not save the sponsor.' };
  }
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

export interface SponsorImportState {
  stage: 'idle' | 'preview' | 'done';
  message?: string;
  error?: string;
  /** Carried between the two steps so the file is uploaded once. */
  csv?: string;
  header?: string[];
  sample?: Record<string, string>[];
  validCount?: number;
  totalRows?: number;
  errors?: SponsorImportOutcome['errors'];
  created?: number;
  updated?: number;
}

/** A whole sponsorship spreadsheet is a few dozen rows; this is generous. */
const MAX_CSV_BYTES = 500_000;

async function readCsv(formData: FormData): Promise<string | { error: string }> {
  const file = formData.get('file');
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_CSV_BYTES) {
      return { error: 'That file is over 500 KB, which is far larger than any sponsor list. Check it is the right file.' };
    }
    return await file.text();
  }
  const pasted = String(formData.get('pasted') ?? '').trim();
  if (pasted) {
    if (pasted.length > MAX_CSV_BYTES) return { error: 'That is more text than the importer takes.' };
    return pasted;
  }
  return { error: 'Choose a CSV file, or paste one in.' };
}

export async function previewSponsorImportAction(
  _prev: SponsorImportState,
  formData: FormData,
): Promise<SponsorImportState> {
  await requireOrganizer();

  const csv = await readCsv(formData);
  if (typeof csv !== 'string') return { stage: 'idle', error: csv.error };

  const preview = previewSponsorCsv(csv);

  return {
    stage: 'preview',
    csv,
    header: preview.header,
    // Three rows is enough to see that the columns landed in the right places,
    // which is the only question a preview has to answer.
    sample: preview.valid.slice(0, 3),
    validCount: preview.valid.length,
    totalRows: preview.totalRows,
    errors: preview.errors,
  };
}

export async function commitSponsorImportAction(
  _prev: SponsorImportState,
  formData: FormData,
): Promise<SponsorImportState> {
  const actor = await requireOrganizer();

  const csv = String(formData.get('csv') ?? '');
  if (!csv) return { stage: 'idle', error: 'The file was lost between steps. Upload it again.' };

  let outcome: SponsorImportOutcome;
  try {
    outcome = await commitSponsorImport({
      text: csv,
      actor,
      allowPartial: formData.get('allowPartial') === 'on',
    });
  } catch (err) {
    recordError('sponsor.import', err);
    return { stage: 'preview', csv, error: err instanceof Error ? err.message : 'The import failed.' };
  }

  if (outcome.created === 0 && outcome.updated === 0) {
    return {
      stage: 'preview',
      csv,
      error:
        outcome.errors.length > 0
          ? 'Nothing was imported. The file still has problems. Fix them, or tick “import the good rows anyway”.'
          : 'Nothing was imported.',
      errors: outcome.errors,
      totalRows: outcome.totalRows,
    };
  }

  revalidatePath(ROUTE);
  revalidatePath('/content/sponsor-center/sponsor-tiering');

  return {
    stage: 'done',
    created: outcome.created,
    updated: outcome.updated,
    errors: outcome.errors,
    totalRows: outcome.totalRows,
    message:
      `Imported ${outcome.created} new ${outcome.created === 1 ? 'sponsor' : 'sponsors'}` +
      (outcome.updated ? `, updated ${outcome.updated} already on the list` : '') +
      (outcome.failed.length ? `, and ${outcome.failed.length} rows failed to write` : '') +
      '.',
  };
}
