import type { UserDoc } from '@kgc/shared';

import { normaliseVariant } from '@/lib/avatar/graph-avatar-core';
import { isOwnAvatarUrl } from '@/lib/photo/photo-core';

/**
 * The fields of `directory/<uid>` the app writes itself, from a profile.
 *
 * Three places write the listing (Edit profile, the privacy switch on Me, and
 * a photo change) and each used to spell the fields out. A full `setDoc`
 * replaces the document, so the one that forgot a field erased it: once the
 * photo is on the listing (T496), saving a new job title would have taken the
 * photo off it. One builder, so every write carries every field.
 *
 * `photoURL` goes on only when it is this person's own upload, the one shape
 * `firestore.rules` accepts here; anything else would refuse the whole write.
 * `updatedAt` is left to the caller, which has the server timestamp.
 */
export function directoryEntryFields(
  uid: string,
  eventId: string,
  profile: Partial<
    Pick<UserDoc, 'name' | 'title' | 'company' | 'interests' | 'avatarVariant' | 'photoURL'>
  >,
  fallbackName = 'Attendee',
): Record<string, unknown> {
  const name = profile.name?.trim() || fallbackName;
  const title = profile.title?.trim();
  const company = profile.company?.trim();
  return {
    eventId,
    uid,
    name: name.slice(0, 120),
    ...(title ? { title: title.slice(0, 120) } : {}),
    ...(company ? { company: company.slice(0, 120) } : {}),
    interests: (profile.interests ?? []).slice(0, 20),
    ...(profile.avatarVariant !== undefined
      ? { avatarVariant: normaliseVariant(profile.avatarVariant) }
      : {}),
    ...(isOwnAvatarUrl(uid, profile.photoURL) ? { photoURL: profile.photoURL } : {}),
  };
}
