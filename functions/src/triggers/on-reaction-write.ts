import { COLLECTIONS, SUBCOLLECTIONS, reactionDocEmoji } from '@kgc/shared';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import type { DocumentSnapshot } from 'firebase-admin/firestore';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';

import { TRIGGER } from '../runtime-options.js';

/** Whether a reaction document counts: it exists and stands for one emoji. */
function counts(snap: DocumentSnapshot | undefined): boolean {
  return !!snap?.exists && reactionDocEmoji(snap.id, snap.get('emoji')) !== undefined;
}

/**
 * A reaction the rules let through but that does not stand for its emoji
 * (T505): a `{uid}__{hex}` id whose key does not spell `emoji`. The rules
 * check that `emoji` is one emoji and that the key is hex, but cannot
 * decode the key, so this is where the pair is checked. Such a document is
 * deleted and never counted. The app already ignores it.
 */
function isForged(snap: DocumentSnapshot | undefined): boolean {
  return !!snap?.exists && !counts(snap);
}

/**
 * `communityPosts/{postId}/reactions/{id}` — see functions/SPEC.md #2.
 *
 * One document per person per emoji. `reactionCount` moves only when a
 * counting document appears or disappears; an `update` in place (a user
 * changing their emoji, per `firestore.rules`' `allow create, update`) must
 * not move the count at all. A forged document is removed, and since it was
 * never counted its removal does not move the count either.
 */
export const onReactionWrite = onDocumentWritten(
  { document: `${COLLECTIONS.communityPosts}/{postId}/${SUBCOLLECTIONS.reactions}/{uid}`, ...TRIGGER },
  async (event) => {
    const before = event.data?.before;
    const after = event.data?.after;
    const delta = Number(counts(after)) - Number(counts(before));

    if (isForged(after)) await after!.ref.delete();
    if (delta === 0) return;

    const { postId } = event.params;
    await getFirestore()
      .collection(COLLECTIONS.communityPosts)
      .doc(postId)
      .update({ reactionCount: FieldValue.increment(delta) });
  },
);

/**
 * `communityPosts/{postId}/replies/{replyId}/reactions/{id}` (T505).
 *
 * Replies keep no reaction counter, so this only removes a forged document,
 * the same check as on a post.
 */
export const onReplyReactionWrite = onDocumentWritten(
  {
    document: `${COLLECTIONS.communityPosts}/{postId}/${SUBCOLLECTIONS.replies}/{replyId}/${SUBCOLLECTIONS.reactions}/{id}`,
    ...TRIGGER,
  },
  async (event) => {
    const after = event.data?.after;
    if (isForged(after)) await after!.ref.delete();
  },
);
