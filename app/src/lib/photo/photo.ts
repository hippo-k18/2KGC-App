import { deleteField, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { deleteObject, getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import { COLLECTIONS, EVENT_ID, type UserDoc } from '@kgc/shared';

import { directoryEntryFields } from '@/lib/data/directory-entry-core';
import { getDb, getFirebaseStorage } from '@/lib/firebase/client';

import {
  avatarObjectPath,
  avatarPathFromUrl,
  canonicalStorageUrl,
  centreSquare,
  checkEncoded,
  checkPicked,
  PHOTO_QUALITY,
  targetSide,
} from './photo-core';

/**
 * Adding, changing and removing your profile photo (T496). The checks and the
 * sizes are in `photo-core.ts`; this file only talks to the picker, the
 * encoder, Storage and Firestore.
 *
 * Works on the live project today: `storage.rules` has allowed a ticket holder
 * to write `avatars/<own uid>/…` since T463 (ruleset 646a0589), with no
 * cross-service read, so it does not wait on the IAM grant the feedback
 * screenshots wait on. What other people see needs the `directory` rule in
 * this branch's `firestore.rules`; until that is published only the owner
 * sees their own photo.
 */

export type PhotoResult =
  { ok: true; photoURL?: string } | { ok: false; cancelled?: true; message: string };

type Profile = Partial<
  Pick<
    UserDoc,
    'name' | 'title' | 'company' | 'interests' | 'photoURL' | 'visibleInDirectory'
  >
>;

const PICK: ImagePicker.ImagePickerOptions = {
  mediaTypes: ['images'],
  allowsEditing: true,
  aspect: [1, 1],
  quality: 1,
  exif: false,
};

/** Take a selfie or pick from the library. Null when the person backs out. */
export async function pickPhoto(
  from: 'camera' | 'library',
): Promise<PhotoResult & { uri?: string }> {
  try {
    let result: ImagePicker.ImagePickerResult;
    if (from === 'camera') {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        return {
          ok: false,
          message: 'KGC cannot use the camera. Allow it in Settings, or choose a photo instead.',
        };
      }
      result = await ImagePicker.launchCameraAsync({
        ...PICK,
        cameraType: ImagePicker.CameraType.front,
      });
    } else {
      // The system photo picker needs no permission on iOS 14+ or Android 13+.
      result = await ImagePicker.launchImageLibraryAsync(PICK);
    }
    if (result.canceled || !result.assets?.length)
      return { ok: false, cancelled: true, message: '' };
    const asset = result.assets[0];
    const check = checkPicked(asset);
    if (!check.ok) return check;
    return { ok: true, uri: asset.uri };
  } catch (e) {
    console.warn('[photo] picker failed:', (e as Error).message);
    return { ok: false, message: 'That did not work. Try again.' };
  }
}

/** Square, at most 512 px, JPEG. Returns a local file URI. */
export async function preparePhoto(uri: string): Promise<string> {
  const original = await ImageManipulator.manipulate(uri).renderAsync();
  const crop = centreSquare(original.width, original.height);
  const side = targetSide(crop ? crop.width : Math.min(original.width, original.height));
  let ctx = ImageManipulator.manipulate(original);
  if (crop) ctx = ctx.crop(crop);
  const rendered = await ctx.resize({ width: side, height: side }).renderAsync();
  const saved = await rendered.saveAsync({
    compress: PHOTO_QUALITY,
    format: SaveFormat.JPEG,
  });
  return saved.uri;
}

async function readBlob(uri: string): Promise<Blob> {
  const res = await fetch(uri);
  return res.blob();
}

/** Upload a prepared JPEG and make it the profile photo. */
export async function setProfilePhoto(
  uid: string,
  localUri: string,
  profile: Profile | null,
): Promise<PhotoResult> {
  try {
    const blob = await readBlob(localUri);
    return await uploadAndSave(uid, blob, profile);
  } catch (e) {
    console.warn('[photo] upload failed:', (e as Error).message);
    return {
      ok: false,
      message: 'Your photo did not upload. Check your connection and try again.',
    };
  }
}

async function uploadAndSave(
  uid: string,
  blob: Blob,
  profile: Profile | null,
): Promise<PhotoResult> {
  const size = checkEncoded(blob.size);
  if (!size.ok) return size;

  const path = avatarObjectPath(uid, Date.now());
  const object = ref(getFirebaseStorage(), path);
  await uploadBytes(object, blob, {
    contentType: 'image/jpeg',
    cacheControl: 'public, max-age=31536000',
  });
  const photoURL = canonicalStorageUrl(await getDownloadURL(object));

  await setDoc(
    doc(getDb(), COLLECTIONS.users, uid),
    { photoURL, updatedAt: serverTimestamp() },
    { merge: true },
  );
  await relist(uid, { ...profile, photoURL });

  // The previous upload is no longer pointed at by anything. Best effort: a
  // leftover file costs a few KB and is overwritten by nothing.
  const previous = avatarPathFromUrl(uid, profile?.photoURL);
  if (previous && previous !== path) {
    await deleteObject(ref(getFirebaseStorage(), previous)).catch(() => undefined);
  }
  return { ok: true, photoURL };
}

/** Take the photo off the profile and the listing, and delete the file. */
export async function removeProfilePhoto(
  uid: string,
  profile: Profile | null,
): Promise<PhotoResult> {
  try {
    await setDoc(
      doc(getDb(), COLLECTIONS.users, uid),
      { photoURL: deleteField(), updatedAt: serverTimestamp() },
      { merge: true },
    );
    await relist(uid, { ...profile, photoURL: undefined });
    const previous = avatarPathFromUrl(uid, profile?.photoURL);
    if (previous) await deleteObject(ref(getFirebaseStorage(), previous)).catch(() => undefined);
    return { ok: true };
  } catch (e) {
    console.warn('[photo] remove failed:', (e as Error).message);
    return {
      ok: false,
      message: 'Could not remove your photo. Check your connection and try again.',
    };
  }
}

/**
 * Rewrite the directory listing with the new photo, when the person is listed.
 * The mirror trigger would do this once Cloud Functions are deployed; until
 * then, as with every other profile field, the app does it.
 */
async function relist(uid: string, profile: Profile) {
  if (!profile.visibleInDirectory) return;
  await setDoc(doc(getDb(), COLLECTIONS.directory, uid), {
    ...directoryEntryFields(uid, EVENT_ID, profile),
    updatedAt: serverTimestamp(),
  });
}

/**
 * The Google account's photo as the default photo (T496 #5), for someone who
 * signed in with Google and has none. Only a JPEG is taken, because that is
 * the one type the listing rule names; anything else leaves the profile as it
 * was and the person can add a photo themselves.
 */
export async function importGooglePhoto(
  uid: string,
  url: string,
  profile: Profile | null,
): Promise<PhotoResult> {
  try {
    const blob = await readBlob(url);
    if (blob.type && blob.type !== 'image/jpeg') return { ok: false, message: 'Not a JPEG' };
    return await uploadAndSave(uid, blob, profile);
  } catch (e) {
    console.warn('[photo] Google photo import failed:', (e as Error).message);
    return { ok: false, message: 'Could not import the Google photo.' };
  }
}

/**
 * A photo for a community post (T555): the same square JPEG as a profile
 * photo, under `communityPhotos/<uid>/<ms>.jpg`, which `storage.rules` and the
 * post rule in `firestore.rules` both expect. Returns the stored URL.
 */
export async function uploadPostPhoto(
  uid: string,
  localUri: string,
): Promise<{ ok: true; url: string } | { ok: false; message: string }> {
  try {
    const prepared = await preparePhoto(localUri);
    const blob = await readBlob(prepared);
    const size = checkEncoded(blob.size);
    if (!size.ok) return size;
    const object = ref(getFirebaseStorage(), `communityPhotos/${uid}/${Date.now()}.jpg`);
    await uploadBytes(object, blob, {
      contentType: 'image/jpeg',
      cacheControl: 'public, max-age=31536000',
    });
    return { ok: true, url: canonicalStorageUrl(await getDownloadURL(object)) };
  } catch (e) {
    console.warn('[photo] post photo upload failed:', (e as Error).message);
    return { ok: false, message: 'The photo did not upload. Post without it, or try again.' };
  }
}
