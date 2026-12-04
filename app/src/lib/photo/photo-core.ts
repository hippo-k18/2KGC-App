/**
 * Profile photos (T496): the arithmetic and the checks, without React Native
 * or Firebase, so `photo-core.test.ts` pins them.
 *
 * The flow in `photo.ts`: pick or take a picture, crop it square, shrink it to
 * at most 512 px and save it as a JPEG, upload it to
 * `avatars/<uid>/<ms>.jpg`, then write its download URL to `users/<uid>` and,
 * when the person is listed, to `directory/<uid>`.
 *
 * Every limit here mirrors a rule:
 *
 *   · `storage.rules` (live since T463, ruleset 646a0589): own folder only, a
 *     ticket holder, not the demo login, `image/jpeg` among the allowed types,
 *     more than 0 bytes and at most 2 MB.
 *   · `firestore.rules` `users`: `photoURL` must be a Storage download URL.
 *   · `firestore.rules` `directory`: `photoURL` must be the download URL of
 *     this person's own `avatars/<uid>/<13 digits>.jpg` (`isOwnAvatarUrl`
 *     below is the same pattern, and `tests/rules/avatar-photo.test.ts`
 *     checks the two agree).
 */

/** The longest side we keep. Plenty for a 96 pt circle at 3x, and ~40-80 KB. */
export const PHOTO_MAX_SIDE = 512;
/** JPEG quality passed to the encoder. */
export const PHOTO_QUALITY = 0.8;
/** `storage.rules` refuses anything bigger. */
export const PHOTO_MAX_BYTES = 2 * 1024 * 1024;
/** Smaller than this is not a photo anyone could recognise. */
export const PHOTO_MIN_SIDE = 64;

export const STORAGE_ORIGIN = 'https://firebasestorage.googleapis.com';

/** `avatars/<uid>/<ms since epoch>.jpg`: a new name per upload, so caches never show the old face. */
export function avatarObjectPath(uid: string, nowMs: number): string {
  const ms = String(Math.floor(nowMs)).padStart(13, '0');
  return `avatars/${uid}/${ms}.jpg`;
}

export interface Crop {
  originX: number;
  originY: number;
  width: number;
  height: number;
}

/**
 * The centred square of a picture, or null when it is square already. The
 * pickers crop square when they can (iOS always, Android with `aspect`), so
 * this is the backstop for a picker that did not.
 */
export function centreSquare(width: number, height: number): Crop | null {
  const w = Math.floor(width);
  const h = Math.floor(height);
  if (w === h) return null;
  const side = Math.min(w, h);
  return {
    originX: Math.floor((w - side) / 2),
    // A portrait photo keeps more of the top: faces are rarely in the bottom half.
    originY: h > w ? Math.floor((h - side) / 3) : 0,
    width: side,
    height: side,
  };
}

/** The side to resize the square to: never upscaled, never above the cap. */
export function targetSide(side: number): number {
  return Math.max(1, Math.min(Math.floor(side), PHOTO_MAX_SIDE));
}

export type PickedCheck = { ok: true } | { ok: false; message: string };

/** What the picker handed back, checked before we spend time encoding it. */
export function checkPicked(asset: {
  width?: number;
  height?: number;
  mimeType?: string | null;
  type?: string | null;
}): PickedCheck {
  if (asset.type && asset.type !== 'image')
    return { ok: false, message: 'Pick a photo, not a video.' };
  if (asset.mimeType && !/^image\//i.test(asset.mimeType)) {
    return { ok: false, message: 'That file is not a photo.' };
  }
  const side = Math.min(asset.width ?? 0, asset.height ?? 0);
  if (side > 0 && side < PHOTO_MIN_SIDE)
    return { ok: false, message: 'That photo is too small. Try another one.' };
  return { ok: true };
}

/** The encoded file, checked against `storage.rules` before the upload is tried. */
export function checkEncoded(bytes: number): PickedCheck {
  if (!(bytes > 0))
    return {
      ok: false,
      message: 'That photo could not be read. Try another one.',
    };
  if (bytes > PHOTO_MAX_BYTES)
    return { ok: false, message: 'That photo is too large. Try another one.' };
  return { ok: true };
}

/**
 * The download URL in the form production issues, whatever host answered.
 *
 * Against the Storage emulator `getDownloadURL` gives
 * `http://<host>:<port>/v0/b/...`, which the rules (rightly) refuse to store.
 * The path and token are the same, so the app stores the production form and
 * `displayUrl` turns it back for an emulator build.
 */
export function canonicalStorageUrl(url: string): string {
  const m = /^https?:\/\/[^/]+(\/v0\/b\/.*)$/.exec(url);
  return m ? `${STORAGE_ORIGIN}${m[1]}` : url;
}

/** For an emulator build: the stored URL pointed back at the local Storage emulator. */
export function displayUrl(url: string, emulatorOrigin: string | null): string {
  if (!emulatorOrigin || !url.startsWith(`${STORAGE_ORIGIN}/`)) return url;
  return `${emulatorOrigin.replace(/\/$/, '')}${url.slice(STORAGE_ORIGIN.length)}`;
}

/** Buckets a stored avatar URL may name: this project's, or an emulator's `demo-` one. */
const BUCKET =
  '(kgc-conference-app-and-website|demo-[a-z0-9-]+)[.](firebasestorage[.]app|appspot[.]com)';

/** The same pattern `firestore.rules` applies to `directory/<uid>.photoURL`. */
export function ownAvatarPattern(uid: string): RegExp {
  return new RegExp(
    `^https://firebasestorage[.]googleapis[.]com/v0/b/${BUCKET}/o/avatars%2F${uid}%2F[0-9]{13}[.]jpg[?]alt=media&token=[A-Za-z0-9-]{1,64}$`,
  );
}

export function isOwnAvatarUrl(uid: string, url: unknown): url is string {
  return (
    typeof url === 'string' &&
    url.length <= 400 &&
    /^[A-Za-z0-9_-]{1,128}$/.test(uid) &&
    ownAvatarPattern(uid).test(url)
  );
}

/** The Storage object path inside one of our avatar URLs, for deleting the old one. */
export function avatarPathFromUrl(uid: string, url: string | undefined): string | null {
  if (!url || !isOwnAvatarUrl(uid, url)) return null;
  const m = /\/o\/([^?]+)\?/.exec(url);
  return m ? decodeURIComponent(m[1]) : null;
}

/**
 * A Google profile photo at a useful size. Google serves them with a size
 * suffix (`=s96-c`); asking for `=s512-c` gets a square 512 px crop.
 */
export function googlePhotoAtSize(
  url: string | null | undefined,
  side = PHOTO_MAX_SIDE,
): string | null {
  if (!url || !/^https:\/\/[a-z0-9.-]*googleusercontent\.com\//i.test(url)) return null;
  const base = url.replace(/=[a-z0-9-]+$/i, '');
  return `${base}=s${side}-c`;
}

/**
 * Whether to show the "Add a photo" step after sign-in: a profile that has
 * loaded, has no photo, and has not been skipped on this phone.
 */
export function shouldPromptForPhoto(input: {
  profileLoaded: boolean;
  photoURL?: string;
  skipped: boolean;
  demo?: boolean;
}): boolean {
  return input.profileLoaded && !input.photoURL && !input.skipped && !input.demo;
}
