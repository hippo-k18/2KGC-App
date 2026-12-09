import type { ExhibitorDoc, ExhibitorListingDoc } from '@kgc/shared';

/**
 * What `exhibitorListings/{id}` should hold for one exhibitor, or null for "no
 * listing at all" (T523, from the T521 audit).
 *
 * The dashboard now writes the projection itself on every exhibitor and booth
 * change, so the app's Sponsors list shows real exhibitors without waiting on
 * the undeployed `mirrorExhibitorListing` trigger. The rules are the trigger's
 * (`functions/src/lib/exhibitor-listing.ts`), copied rather than imported
 * because neither package can import the other; `exhibitor-listing-core.test.ts`
 * pins them:
 *
 * - only a `confirmed` exhibitor has a listing; provisional and cancelled have
 *   none (absent, not flagged: rules filter documents, not fields);
 * - the booth number is the lowest **assigned** booth, never a held one and
 *   never the free-text `boothNumber`;
 * - only a Firebase Storage logo URL and an http(s) website are published, and
 *   the text fields are capped.
 *
 * Both writers produce the same document, so running both is harmless.
 */
export type ListingFields = Omit<ExhibitorListingDoc, 'createdAt' | 'updatedAt'>;

const NAME_MAX = 120;
const DESCRIPTION_MAX = 1_000;
const WEBSITE_MAX = 300;
const STORAGE_PREFIX = 'https://firebasestorage.googleapis.com/';

export function isStorageLogoUrl(url: unknown): url is string {
  if (typeof url !== 'string' || !url.startsWith(STORAGE_PREFIX)) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname === 'firebasestorage.googleapis.com';
  } catch {
    return false;
  }
}

function isWebUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export function listingFor(
  exhibitorId: string,
  exhibitor: ExhibitorDoc | undefined,
  booths: readonly { status?: string; number?: string }[],
): ListingFields | null {
  if (!exhibitor || exhibitor.status !== 'confirmed') return null;
  const boothNumber = booths
    .filter((b) => b.status === 'assigned' && typeof b.number === 'string' && b.number !== '')
    .map((b) => b.number as string)
    .sort((a, b) => a.localeCompare(b))[0];
  return {
    eventId: exhibitor.eventId,
    exhibitorId,
    name: (exhibitor.name ?? '').slice(0, NAME_MAX),
    ...(boothNumber ? { boothNumber } : {}),
    ...(isStorageLogoUrl(exhibitor.logoURL) ? { logoURL: exhibitor.logoURL } : {}),
    ...(exhibitor.description ? { description: exhibitor.description.slice(0, DESCRIPTION_MAX) } : {}),
    ...(isWebUrl(exhibitor.website) ? { website: exhibitor.website.slice(0, WEBSITE_MAX) } : {}),
  };
}

/** True when the stored listing already equals `next`, timestamps aside. */
export function sameListing(stored: Record<string, unknown> | undefined, next: ListingFields): boolean {
  if (!stored) return false;
  const keys = new Set([
    ...Object.keys(next),
    ...Object.keys(stored).filter((k) => k !== 'createdAt' && k !== 'updatedAt'),
  ]);
  for (const k of keys) if (stored[k] !== (next as Record<string, unknown>)[k]) return false;
  return true;
}
