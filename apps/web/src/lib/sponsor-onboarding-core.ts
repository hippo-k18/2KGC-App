/**
 * The pure half of the sponsor onboarding form (T523): what a posted form
 * becomes, and what an uploaded logo is allowed to be. No Firestore, no
 * `server-only`, so the unit tests import it directly. The store is
 * `sponsor-onboarding.ts`.
 */

/** What `validateSponsorDraft` in `@kgc/shared` reads. */
export interface SponsorDraftForm {
  name: string;
  description: string;
  website: string;
  links: string;
  wantsBooth: boolean;
  boothNeeds: string;
  staff: string;
  sessionTitle: string;
}

/**
 * The form fields, read by name from a posted form.
 *
 * Only these eight names are read. A posted `sponsorId`, `tier`, `status`,
 * `logoURL` or `eventId` is never looked at, so there is no field on the page
 * or off it that can pick a tier, approve a draft or point the write at
 * another sponsor. Whose invite this is comes from the token alone.
 */
export function readDraftForm(form: { get(name: string): unknown }): SponsorDraftForm {
  const text = (name: string, max: number) => {
    const v = form.get(name);
    return typeof v === 'string' ? v.slice(0, max) : '';
  };
  return {
    name: text('name', 500),
    description: text('description', 10_000),
    website: text('website', 1000),
    links: text('links', 5000),
    wantsBooth: form.get('wantsBooth') === 'on' || form.get('wantsBooth') === 'true',
    boothNeeds: text('boothNeeds', 5000),
    staff: text('staff', 10_000),
    sessionTitle: text('sessionTitle', 1000),
  };
}

/**
 * The logo cap. Under the website's 4 MB Server Action body limit
 * (`next.config.ts`) with room for the rest of the form, and the picker shrinks
 * anything bigger in the browser first, so a phone photo of a banner still
 * goes through.
 */
export const MAX_LOGO_BYTES = 2 * 1024 * 1024;

/**
 * What a logo may be. The dashboard's list (`apps/organizer/src/lib/upload-limits.ts`).
 *
 * No SVG: Firebase serves an object back with the type it was stored under,
 * so an SVG is a script-bearing page on a Google domain for anyone with the
 * URL. Sponsors who only have a vector logo can export a PNG.
 */
export const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;
export type LogoType = (typeof LOGO_TYPES)[number];

export const LOGO_EXTENSIONS: Record<LogoType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

/**
 * What the file is, from its first bytes. `File.type` is the browser's guess
 * from the name and is trivially spoofed; this decides the stored content type.
 * The same checks as the dashboard's `sniffImageType`, which this site cannot
 * import.
 */
export function sniffLogoType(bytes: Uint8Array): LogoType | undefined {
  const at = (i: number) => bytes[i];
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.slice(start, end));
  if (
    bytes.length > 8 &&
    at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47 &&
    at(4) === 0x0d && at(5) === 0x0a && at(6) === 0x1a && at(7) === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes.length > 3 && at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'image/jpeg';
  if (bytes.length > 6 && (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a')) return 'image/gif';
  if (bytes.length > 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return undefined;
}

/** Why a logo was refused, in words for the sponsor. Null when it is fine. */
export function logoProblem(size: number, bytes: Uint8Array | null): string | null {
  if (size === 0) return 'That file is empty.';
  if (size > MAX_LOGO_BYTES) {
    return `That image is ${(size / 1024 / 1024).toFixed(1)} MB. The limit is ${MAX_LOGO_BYTES / 1024 / 1024} MB.`;
  }
  if (bytes && !sniffLogoType(bytes)) return 'That file is not a PNG, JPEG, WebP or GIF image.';
  return null;
}

/** `sponsorInvites/{inviteId}/logo.png`. The invite id comes from a verified token only. */
export function logoPath(inviteId: string, type: LogoType): string {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(inviteId)) throw new Error('Not an invite id.');
  return `sponsorInvites/${inviteId}/logo.${LOGO_EXTENSIONS[type]}`;
}
