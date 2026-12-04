import { describe, expect, it } from 'vitest';

import {
  avatarObjectPath,
  avatarPathFromUrl,
  canonicalStorageUrl,
  centreSquare,
  checkEncoded,
  checkPicked,
  displayUrl,
  googlePhotoAtSize,
  isOwnAvatarUrl,
  PHOTO_MAX_BYTES,
  shouldPromptForPhoto,
  targetSide,
} from './photo-core';

const UID = 'NyX55bdvl0h9Zg2BgV0PwFlOAMV9';
const PROD = `https://firebasestorage.googleapis.com/v0/b/kgc-conference-app-and-website.firebasestorage.app/o/avatars%2F${UID}%2F1764806400000.jpg?alt=media&token=0b6a1c2e-1111-4a4a-9a9a-123456789abc`;

describe('avatarObjectPath', () => {
  it('is the own folder and a 13-digit name, the shape the rules accept', () => {
    expect(avatarObjectPath(UID, 1764806400000)).toBe(`avatars/${UID}/1764806400000.jpg`);
    expect(avatarObjectPath('u', 1.5)).toBe('avatars/u/0000000000001.jpg');
  });
});

describe('square crop and size', () => {
  it('crops the centred square, keeping more of the top of a portrait', () => {
    expect(centreSquare(400, 400)).toBeNull();
    expect(centreSquare(1200, 800)).toEqual({
      originX: 200,
      originY: 0,
      width: 800,
      height: 800,
    });
    expect(centreSquare(800, 1100)).toEqual({
      originX: 0,
      originY: 100,
      width: 800,
      height: 800,
    });
  });

  it('shrinks to 512 at most and never enlarges', () => {
    expect(targetSide(3024)).toBe(512);
    expect(targetSide(300)).toBe(300);
    expect(targetSide(0)).toBe(1);
  });
});

describe('validation', () => {
  it('accepts a normal photo', () => {
    expect(
      checkPicked({
        width: 3024,
        height: 4032,
        mimeType: 'image/heic',
        type: 'image',
      }),
    ).toEqual({ ok: true });
    // Some pickers omit the mime type; dimensions alone are fine.
    expect(checkPicked({ width: 800, height: 800 })).toEqual({ ok: true });
  });

  it('refuses a video, a non-image and a thumbnail', () => {
    expect(checkPicked({ width: 800, height: 800, type: 'video' }).ok).toBe(false);
    expect(checkPicked({ width: 800, height: 800, mimeType: 'application/pdf' }).ok).toBe(false);
    expect(checkPicked({ width: 40, height: 400, mimeType: 'image/png' }).ok).toBe(false);
  });

  it('checks the encoded size against the 2 MB storage rule', () => {
    expect(checkEncoded(48_000)).toEqual({ ok: true });
    expect(checkEncoded(PHOTO_MAX_BYTES).ok).toBe(true);
    expect(checkEncoded(PHOTO_MAX_BYTES + 1).ok).toBe(false);
    expect(checkEncoded(0).ok).toBe(false);
    expect(checkEncoded(Number.NaN).ok).toBe(false);
  });
});

describe('storage URLs', () => {
  it('stores the production form even when the emulator answered', () => {
    const emu = `http://localhost:9496/v0/b/demo-kgc-preview.appspot.com/o/avatars%2F${UID}%2F1764806400000.jpg?alt=media&token=abc`;
    const stored = canonicalStorageUrl(emu);
    expect(stored).toBe(
      `https://firebasestorage.googleapis.com/v0/b/demo-kgc-preview.appspot.com/o/avatars%2F${UID}%2F1764806400000.jpg?alt=media&token=abc`,
    );
    expect(isOwnAvatarUrl(UID, stored)).toBe(true);
    expect(displayUrl(stored, 'http://localhost:9496')).toBe(emu);
    expect(displayUrl(stored, null)).toBe(stored);
    expect(canonicalStorageUrl(PROD)).toBe(PROD);
  });

  it("isOwnAvatarUrl: only the owner's own upload in our bucket", () => {
    expect(isOwnAvatarUrl(UID, PROD)).toBe(true);
    expect(isOwnAvatarUrl('someoneElse', PROD)).toBe(false);
    expect(
      isOwnAvatarUrl(UID, PROD.replace('kgc-conference-app-and-website', 'attacker-bucket')),
    ).toBe(false);
    expect(isOwnAvatarUrl(UID, PROD.replace('avatars%2F', 'speakers%2F'))).toBe(false);
    expect(isOwnAvatarUrl(UID, PROD.replace('.jpg', '.svg'))).toBe(false);
    expect(
      isOwnAvatarUrl(
        UID,
        PROD.replace('https://firebasestorage.googleapis.com', 'https://evil.example'),
      ),
    ).toBe(false);
    expect(isOwnAvatarUrl(UID, `${PROD}&x=1`)).toBe(false);
    expect(isOwnAvatarUrl('a.*', PROD)).toBe(false);
  });

  it('finds the object path of our own upload, for deleting it', () => {
    expect(avatarPathFromUrl(UID, PROD)).toBe(`avatars/${UID}/1764806400000.jpg`);
    expect(avatarPathFromUrl(UID, 'https://example.com/a.jpg')).toBeNull();
    expect(avatarPathFromUrl(UID, undefined)).toBeNull();
  });

  it('asks Google for a 512 px square of a profile photo', () => {
    expect(googlePhotoAtSize('https://lh3.googleusercontent.com/a/ACg8ocK=s96-c')).toBe(
      'https://lh3.googleusercontent.com/a/ACg8ocK=s512-c',
    );
    expect(googlePhotoAtSize('https://lh3.googleusercontent.com/a/ACg8ocK')).toBe(
      'https://lh3.googleusercontent.com/a/ACg8ocK=s512-c',
    );
    expect(googlePhotoAtSize('https://example.com/a.jpg')).toBeNull();
    expect(googlePhotoAtSize(null)).toBeNull();
  });
});

describe('shouldPromptForPhoto', () => {
  it('asks once a loaded profile has no photo and was not skipped', () => {
    expect(shouldPromptForPhoto({ profileLoaded: true, skipped: false })).toBe(true);
    expect(shouldPromptForPhoto({ profileLoaded: false, skipped: false })).toBe(false);
    expect(shouldPromptForPhoto({ profileLoaded: true, skipped: true })).toBe(false);
    expect(
      shouldPromptForPhoto({
        profileLoaded: true,
        skipped: false,
        photoURL: PROD,
      }),
    ).toBe(false);
    expect(shouldPromptForPhoto({ profileLoaded: true, skipped: false, demo: true })).toBe(false);
  });
});
