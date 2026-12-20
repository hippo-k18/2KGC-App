/**
 * The photo on a community post (T555) and when it goes (T615).
 *
 * A post carries at most one photo, `imageUrl`, which the rules only accept as
 * the poster's own upload: `communityPhotos/<uid>/<13-digit ms>.jpg` in this
 * project's bucket (`isOwnPostPhotoUrl` in `firestore.rules`). When the author
 * deletes the post, the trigger in `triggers/on-post-removed.ts` deletes that
 * file, so its token link stops working for anyone who kept it.
 *
 * Only on the author's Delete: a post a moderator hid keeps its photo, so the
 * moderator can still read it and put it back.
 */

/** This project's bucket or an emulator's `demo-` one, as in the rules. */
const BUCKET = '(?:kgc-conference-app-and-website|demo-[a-z0-9-]+)[.](?:firebasestorage[.]app|appspot[.]com)';

export interface PostPhoto {
  bucket: string;
  /** The object, `communityPhotos/<uid>/<ms>.jpg`. */
  path: string;
  /**
   * Every download URL for this object starts with this (only the token after
   * it differs), so a range query on it finds any post using the same file.
   */
  urlPrefix: string;
}

/**
 * The object behind `url` when it is `authorId`'s own post photo in the exact
 * form the rules accept, or null. Anything else is not ours to delete.
 */
export function ownPostPhoto(authorId: unknown, url: unknown): PostPhoto | null {
  if (typeof authorId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(authorId)) return null;
  if (typeof url !== 'string' || url.length > 400) return null;
  const m = new RegExp(
    `^(https://firebasestorage[.]googleapis[.]com/v0/b/(${BUCKET})/o/communityPhotos%2F${authorId}%2F([0-9]{13})[.]jpg[?]alt=media&token=)[A-Za-z0-9-]{1,64}$`,
  ).exec(url);
  if (!m) return null;
  return { bucket: m[2], path: `communityPhotos/${authorId}/${m[3]}.jpg`, urlPrefix: m[1] };
}

type Status = { status?: unknown } | undefined;

/** True on the one write that turns a post into one its author deleted. */
export function becameRemoved(before: Status, after: Status): boolean {
  return !!before && !!after && before.status !== 'removed' && after.status === 'removed';
}
