'use server';

import { revalidatePath } from 'next/cache';
import { FieldValue } from 'firebase-admin/firestore';
import {
  COLLECTIONS,
  SUBCOLLECTIONS,
  TOPIC_DESCRIPTION_MAX,
  TOPIC_TITLE_MAX,
  TOPIC_TITLE_MIN,
  normaliseTopicTitle,
  topicKey,
} from '@kgc/shared';
import { appendAudit } from '@/lib/audit';
import { requireOrganizer } from '@/lib/auth';
import { db } from '@/lib/firestore';
import { recordError } from '@/lib/errors';
import { ROUTES } from '@/lib/nav';

/**
 * Hiding and restoring community content.
 *
 * Every action is a status change, never a delete. An organizer moderating
 * during an event will hide the wrong thing at some point, at speed — `hidden`
 * is one click from reversible and a delete is not. And when something is
 * hidden *because* it was abusive, the post is the evidence a code-of-conduct
 * process needs; destroying it destroys the only record of what happened.
 *
 * Both actions take the whole decision from the form rather than toggling,
 * because a toggle read from a stale page hides the thing the organizer was
 * trying to restore.
 */

async function setStatus(
  ref: FirebaseFirestore.DocumentReference,
  status: 'visible' | 'hidden',
  actor: string,
  what: 'post' | 'reply' | 'topic',
  targetId: string,
) {
  /*
   * Something its author deleted stays deleted (T611). Restore would publish
   * words they took back, and Hide would lose who took them down. Read and
   * written together, so a Delete on a phone cannot land in between.
   */
  const before = await db().runTransaction(async (tx) => {
    const current = (await tx.get(ref)).data()?.status ?? 'visible';
    if (current !== 'removed') tx.update(ref, { status, updatedAt: new Date() });
    return current;
  });
  if (before === 'removed') return;
  await appendAudit({
    actor,
    action: 'moderation.setStatus',
    targetPath: ref.path,
    targetId,
    before: { status: before },
    after: { status, kind: what },
  });
}

export async function moderatePostAction(formData: FormData): Promise<void> {
  const actor = await requireOrganizer();
  const id = String(formData.get('id') ?? '');
  const status = String(formData.get('status') ?? '') === 'hidden' ? 'hidden' : 'visible';
  if (!id) return;

  try {
    await setStatus(
      db().collection(COLLECTIONS.communityPosts).doc(id),
      status,
      actor,
      'post',
      id,
    );
  } catch (err) {
    recordError('moderation.post', err);
  }
  revalidatePath(ROUTES.moderateBoard);
}

export async function moderateReplyAction(formData: FormData): Promise<void> {
  const actor = await requireOrganizer();
  const postId = String(formData.get('postId') ?? '');
  const id = String(formData.get('id') ?? '');
  const status = String(formData.get('status') ?? '') === 'hidden' ? 'hidden' : 'visible';
  if (!postId || !id) return;

  try {
    await setStatus(
      db()
        .collection(COLLECTIONS.communityPosts)
        .doc(postId)
        .collection(SUBCOLLECTIONS.replies)
        .doc(id),
      status,
      actor,
      'reply',
      id,
    );
  } catch (err) {
    recordError('moderation.reply', err);
  }
  revalidatePath(ROUTES.moderateBoard);
}

/**
 * Destroying a post or a reply, as opposed to hiding it.
 *
 * ── Why this exists at all, given everything above ──────────────────────────
 *
 * The argument for hiding rather than deleting is sound and it is still the
 * default: hidden is one click from reversible, the counters that derive from a
 * document need the document, and when something is hidden *because* it was
 * abusive the post is the evidence a code-of-conduct process needs.
 *
 * It is not sound for every case. A post carrying somebody's home address, a
 * legal takedown, an erasure request under GDPR — for those, "hidden" means the
 * text is still in a collection that any future feature, export or backup can
 * read, and the organizer's only remaining route is the Firebase console. A
 * moderation queue that cannot remove content is a queue whose worst case is
 * handled outside the product, unaudited.
 *
 * ── The evidence objection is answered by the audit entry, not by hiding ────
 *
 * `before` carries the whole document, so the record of what was said and who
 * decided to destroy it outlives the post itself. That is the property hiding
 * was protecting; it survives the delete.
 *
 * A confirmation phrase is required in the UI, because this is the only action
 * in this dashboard that a stale page cannot undo.
 */
async function destroy(
  ref: FirebaseFirestore.DocumentReference,
  actor: string,
  what: 'post' | 'reply',
  targetId: string,
): Promise<void> {
  const snap = await ref.get();
  if (!snap.exists) return;

  /**
   * Replies and reactions go first, then the post.
   *
   * The other order leaves orphans: Firestore deletes are not recursive, a
   * subcollection under a deleted document keeps existing, and the next
   * moderator would see a post with no body and eleven replies under it. The
   * batch is deliberately not a transaction — at conference volumes a thread is
   * tens of documents, and a partial failure here retries cleanly because
   * deleting an already-deleted document is a no-op.
   */
  if (what === 'post') {
    for (const sub of [SUBCOLLECTIONS.replies, SUBCOLLECTIONS.reactions]) {
      const children = await ref.collection(sub).get();
      await Promise.all(children.docs.map((d) => d.ref.delete()));
    }
  }

  await ref.delete();

  await appendAudit({
    actor,
    action: 'moderation.delete',
    targetPath: ref.path,
    targetId,
    before: { kind: what, ...snap.data() },
    after: { deleted: true },
  });
}

export async function deletePostAction(formData: FormData): Promise<void> {
  const actor = await requireOrganizer();
  const id = String(formData.get('id') ?? '');
  if (!id) return;

  try {
    await destroy(db().collection(COLLECTIONS.communityPosts).doc(id), actor, 'post', id);
  } catch (err) {
    recordError('moderation.deletePost', err);
  }
  revalidatePath(ROUTES.moderateBoard);
}

export async function deleteReplyAction(formData: FormData): Promise<void> {
  const actor = await requireOrganizer();
  const postId = String(formData.get('postId') ?? '');
  const id = String(formData.get('id') ?? '');
  if (!postId || !id) return;

  try {
    await destroy(
      db()
        .collection(COLLECTIONS.communityPosts)
        .doc(postId)
        .collection(SUBCOLLECTIONS.replies)
        .doc(id),
      actor,
      'reply',
      id,
    );
  } catch (err) {
    recordError('moderation.deleteReply', err);
  }
  revalidatePath(ROUTES.moderateBoard);
}

// ---------------------------------------------------------------------------
// Topics (T541)
// ---------------------------------------------------------------------------

/**
 * Topics come from people (T541), and organizers moderate them here: rename,
 * pin, hide and delete. Every change is audited with what it was before.
 *
 * A rename keeps the topic's id. The id is the key of the name it was created
 * under, which is what stops a second topic with that name; after a rename,
 * somebody typing the old name still lands in this topic, and the new name is
 * refused if it is already another topic's.
 */
async function topicRef(id: string) {
  const ref = db().collection(COLLECTIONS.communityTopics).doc(id);
  const snap = await ref.get();
  return snap.exists ? { ref, snap } : null;
}

export async function renameTopicAction(formData: FormData): Promise<void> {
  const actor = await requireOrganizer();
  const id = String(formData.get('id') ?? '');
  const title = normaliseTopicTitle(String(formData.get('title') ?? ''));
  const description = String(formData.get('description') ?? '').trim().slice(0, TOPIC_DESCRIPTION_MAX);
  if (!id || !title) return;
  try {
    const found = await topicRef(id);
    if (!found) return;
    // Organizers may use any wording the attendees may not ("Official..."),
    // but not a name that is already another topic's.
    if (title.length < TOPIC_TITLE_MIN || title.length > TOPIC_TITLE_MAX) return;
    const clash = await db().collection(COLLECTIONS.communityTopics).doc(topicKey(title)).get();
    if (clash.exists && clash.id !== id) return;
    const before = found.snap.data() ?? {};
    await found.ref.update({
      title,
      description: description || FieldValue.delete(),
      updatedAt: new Date(),
    });
    await appendAudit({
      actor,
      action: 'moderation.renameTopic',
      targetPath: found.ref.path,
      targetId: id,
      before: { title: before.title, description: before.description ?? null },
      after: { title, description: description || null },
    });
  } catch (err) {
    recordError('moderation.renameTopic', err);
  }
  revalidatePath(ROUTES.moderateBoard);
}

export async function pinTopicAction(formData: FormData): Promise<void> {
  const actor = await requireOrganizer();
  const id = String(formData.get('id') ?? '');
  const pinned = String(formData.get('pinned') ?? '') === 'true';
  if (!id) return;
  try {
    const found = await topicRef(id);
    if (!found) return;
    await found.ref.update({ pinned: pinned ? true : FieldValue.delete(), updatedAt: new Date() });
    await appendAudit({
      actor,
      action: 'moderation.pinTopic',
      targetPath: found.ref.path,
      targetId: id,
      before: { pinned: found.snap.data()?.pinned === true },
      after: { pinned },
    });
  } catch (err) {
    recordError('moderation.pinTopic', err);
  }
  revalidatePath(ROUTES.moderateBoard);
}

export async function moderateTopicAction(formData: FormData): Promise<void> {
  const actor = await requireOrganizer();
  const id = String(formData.get('id') ?? '');
  const status = String(formData.get('status') ?? '') === 'hidden' ? 'hidden' : 'visible';
  if (!id) return;
  try {
    await setStatus(db().collection(COLLECTIONS.communityTopics).doc(id), status, actor, 'topic', id);
  } catch (err) {
    recordError('moderation.topic', err);
  }
  revalidatePath(ROUTES.moderateBoard);
}

/**
 * Deletes a topic. Its posts are not deleted: they stay on the board as posts
 * with no topic, and each can still be hidden or deleted above. A topic full
 * of abuse is a post-by-post decision, not a side effect of removing a name.
 */
export async function deleteTopicAction(formData: FormData): Promise<void> {
  const actor = await requireOrganizer();
  const id = String(formData.get('id') ?? '');
  if (!id) return;
  try {
    const found = await topicRef(id);
    if (!found) return;
    await found.ref.delete();
    await appendAudit({
      actor,
      action: 'moderation.deleteTopic',
      targetPath: found.ref.path,
      targetId: id,
      before: { kind: 'topic', ...found.snap.data() },
      after: { deleted: true },
    });
  } catch (err) {
    recordError('moderation.deleteTopic', err);
  }
  revalidatePath(ROUTES.moderateBoard);
}
