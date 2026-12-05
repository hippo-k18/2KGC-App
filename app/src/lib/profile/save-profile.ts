import { deleteDoc, doc, serverTimestamp, setDoc } from 'firebase/firestore';

import { COLLECTIONS, EVENT_ID, migrateInterests, type UserDoc } from '@kgc/shared';

import { directoryEntryFields } from '@/lib/data/directory-entry-core';
import { getDb } from '@/lib/firebase/client';

export interface ProfileEdits {
  name: string;
  title: string;
  company: string;
  interests: string[];
  /** Edit profile has a bio; the welcome sheet does not, and leaves it alone. */
  bio?: string;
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
): Promise<void> {
  const name = edits.name.trim();
  const interests = migrateInterests(edits.interests);
  await setDoc(
    doc(getDb(), COLLECTIONS.users, uid),
    {
      name,
      title: edits.title.trim(),
      company: edits.company.trim(),
      ...(edits.bio !== undefined ? { bio: edits.bio.trim() } : {}),
      interests,
      onboarded: true,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  // The rules bound every field here, so an over-long name or a 21st interest
  // is refused server-side too.
  const entry = doc(getDb(), COLLECTIONS.directory, uid);
  if (profile?.visibleInDirectory) {
    // Every field, the photo included: this replaces the listing (T496).
    await setDoc(entry, {
      ...directoryEntryFields(uid, EVENT_ID, {
        name,
        title: edits.title,
        company: edits.company,
        interests,
        photoURL: profile.photoURL,
      }),
      updatedAt: serverTimestamp(),
    });
  } else {
    // Hidden means absent, so an edit must not quietly re-list you.
    await deleteDoc(entry).catch(() => undefined);
  }
}
