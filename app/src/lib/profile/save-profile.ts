import { deleteDoc, deleteField, doc, serverTimestamp, setDoc, type Firestore } from 'firebase/firestore';

import {
  COLLECTIONS,
  EVENT_ID,
  migrateInterests,
  parseLinkedIn,
  parseX,
  type ProfileSocial,
  type UserDoc,
} from '@kgc/shared';

import { directoryEntryFields } from '@/lib/data/directory-entry-core';
import { getDb } from '@/lib/firebase/client';

export interface ProfileEdits {
  name: string;
  title: string;
  company: string;
  interests: string[];
  /** Edit profile has a bio; the welcome sheet does not, and leaves it alone. */
  bio?: string;
  /**
   * LinkedIn and X as typed, on Edit profile (T509). Both or neither: the
   * welcome sheet sends neither and leaves the stored links alone. Empty
   * clears a link. The caller shows `parseLinkedIn` / `parseX` errors inline
   * before saving; an invalid value reaching here throws.
   */
  linkedin?: string;
  x?: string;
}

/**
 * The `social` write for `users/{uid}` and the links the listing gets.
 *
 * Under `merge` a nested map merges key by key (gotcha 9), so both keys are
 * named on every write: a cleared link is a `deleteField()`, not an absent
 * key that would leave the old link in place. With neither link the whole
 * map goes.
 */
export function socialWrite(linkedin: string, x: string) {
  const li = parseLinkedIn(linkedin);
  const xx = parseX(x);
  if (!li.ok) throw new Error(li.error);
  if (!xx.ok) throw new Error(xx.error);
  const links: ProfileSocial = {
    ...(li.value ? { linkedin: li.value } : {}),
    ...(xx.value ? { x: xx.value } : {}),
  };
  const field =
    li.value || xx.value
      ? { linkedin: li.value ?? deleteField(), x: xx.value ?? deleteField() }
      : deleteField();
  return { field, links };
}

/**
 * Save your own profile: `users/{uid}`, then the public `directory/{uid}`
 * listing when you are listed (the mirror trigger that would do it is not
 * deployed). Shared by Edit profile and the welcome sheet (T498) so the two
 * cannot write different shapes. Throws on failure; the caller says so.
 */
export async function saveProfile(
  uid: string,
  profile: Partial<UserDoc> | null,
  edits: ProfileEdits,
  /** The conference's store; the active one unless My profile is being pushed (T522). */
  db: Firestore = getDb(),
): Promise<void> {
  const name = edits.name.trim();
  const interests = migrateInterests(edits.interests);
  const social =
    edits.linkedin !== undefined || edits.x !== undefined
      ? socialWrite(edits.linkedin ?? '', edits.x ?? '')
      : null;
  await setDoc(
    doc(db, COLLECTIONS.users, uid),
    {
      name,
      title: edits.title.trim(),
      company: edits.company.trim(),
      ...(edits.bio !== undefined ? { bio: edits.bio.trim() } : {}),
      interests,
      ...(social ? { social: social.field } : {}),
      onboarded: true,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  // The rules bound every field here, so an over-long name or a 21st interest
  // is refused server-side too.
  const entry = doc(db, COLLECTIONS.directory, uid);
  if (profile?.visibleInDirectory) {
    // Every field, the photo included: this replaces the listing (T496).
    await setDoc(entry, {
      ...directoryEntryFields(uid, EVENT_ID, {
        name,
        title: edits.title,
        company: edits.company,
        interests,
        photoURL: profile.photoURL,
        social: social ? social.links : profile.social,
      }),
      updatedAt: serverTimestamp(),
    });
  } else {
    // Hidden means absent, so an edit must not quietly re-list you.
    await deleteDoc(entry).catch(() => undefined);
  }
}
