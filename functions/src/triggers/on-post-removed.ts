import { COLLECTIONS } from '@kgc/shared';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { onDocumentUpdated } from 'firebase-functions/v2/firestore';

import { becameRemoved, ownPostPhoto } from '../lib/community-photo.js';
import { TRIGGER } from '../runtime-options.js';

/**
 * `communityPosts/{postId}`: when its author deletes a post (`status` becomes
 * `removed`, T611), delete its photo from Storage (T615).
 *
 * - Only on that change. A moderator's Hide keeps the photo, so the post can
 *   be restored whole; a later write to a removed post does nothing.
 * - Only the author's own upload, in the exact form the rules accept.
 * - Never a file another post still uses: any post (other than this one, and
 *   not itself deleted by its author) whose `imageUrl` names the same object,
 *   whatever its token, keeps it.
 * - Safe to run twice: a file already gone is not an error.
 *
 * The post document stays, text and `imageUrl` included, for moderators.
 */
export const onCommunityPostRemoved = onDocumentUpdated(
  { document: `${COLLECTIONS.communityPosts}/{postId}`, ...TRIGGER },
  async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!becameRemoved(before, after)) return;
    const photo = ownPostPhoto(after?.authorId, after?.imageUrl);
    if (!photo) return;

    const sharing = await getFirestore()
      .collection(COLLECTIONS.communityPosts)
      .where('imageUrl', '>=', photo.urlPrefix)
      .where('imageUrl', '<', `${photo.urlPrefix}\uf8ff`)
      .get();
    if (sharing.docs.some((d) => d.id !== event.params.postId && d.get('status') !== 'removed')) return;

    await getStorage().bucket(photo.bucket).file(photo.path).delete({ ignoreNotFound: true });
  },
);
