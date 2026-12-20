/**
 * The trigger that deletes a deleted post's photo (T615) must only ever touch
 * a file the rules would have let that author attach: `ownPostPhoto` and
 * `isOwnPostPhotoUrl` in `firestore.rules` give the same verdict on every URL
 * here, and the object it names is the author's own.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { becameRemoved, ownPostPhoto } from '../../functions/src/lib/community-photo';

const RULES = readFileSync(fileURLToPath(new URL('../../firestore.rules', import.meta.url)), 'utf8');

/** The rules' pattern for `uid`, rebuilt from the text of `isOwnPostPhotoUrl`. */
function rulesAccept(uid: string, url: string): boolean {
  const fn = /function isOwnPostPhotoUrl\(url\) \{([\s\S]*?)\n    \}/.exec(RULES)?.[1];
  if (!fn) throw new Error('isOwnPostPhotoUrl not found in firestore.rules');
  const parts = [...fn.matchAll(/'([^']*)'|request\.auth\.uid/g)].map((m) => m[1] ?? uid);
  return url.length <= 400 && new RegExp(`^(?:${parts.join('')})$`).test(url);
}

const A = 'u_Ada-1';
const url = (uid = A, ms = '1797794873820', host = 'kgc-conference-app-and-website.firebasestorage.app', token = 'abc-123') =>
  `https://firebasestorage.googleapis.com/v0/b/${host}/o/communityPhotos%2F${uid}%2F${ms}.jpg?alt=media&token=${token}`;

const CASES: [string, string][] = [
  ['own photo', url()],
  ['appspot bucket', url(A, '1797794873820', 'kgc-conference-app-and-website.appspot.com')],
  ['emulator bucket', url(A, '1797794873820', 'demo-kgc-t611.firebasestorage.app')],
  ['someone else\'s photo', url('u_Bob')],
  ['another bucket', url(A, '1797794873820', 'evil.firebasestorage.app')],
  ['short ms', url(A, '179779487382')],
  ['avatar', url().replace('communityPhotos', 'avatars')],
  ['path climbs', url().replace(`%2F${A}%2F`, `%2F${A}%2F..%2F`)],
  ['encoded slash in uid', url(`${A}%2Fx`)],
  ['no token', url().replace(/&token=.*$/, '')],
  ['bad token', url(A, '1797794873820', undefined, 'a/b')],
  ['http', url().replace('https', 'http')],
  ['extra after token', `${url()}&x=1`],
  ['too long', url(A, '1797794873820', undefined, 'a'.repeat(64)) + 'a'.repeat(400)],
];

describe('ownPostPhoto (T615)', () => {
  it.each(CASES)('agrees with the rules on: %s', (_name, u) => {
    expect(ownPostPhoto(A, u) !== null).toBe(rulesAccept(A, u));
  });

  it('names the author\'s own object, its bucket, and the part every token shares', () => {
    expect(ownPostPhoto(A, url())).toEqual({
      bucket: 'kgc-conference-app-and-website.firebasestorage.app',
      path: `communityPhotos/${A}/1797794873820.jpg`,
      urlPrefix: url().replace(/abc-123$/, ''),
    });
  });

  it('refuses an author id that could change the pattern or the path', () => {
    for (const bad of ['', 'a/b', 'a.b', '.*', 'a%2Fb', 7, null]) expect(ownPostPhoto(bad, url())).toBeNull();
  });
});

describe('becameRemoved (T615)', () => {
  it('is true only on the change into removed', () => {
    expect(becameRemoved({ status: 'visible' }, { status: 'removed' })).toBe(true);
    expect(becameRemoved({}, { status: 'removed' })).toBe(true);
    expect(becameRemoved({ status: 'removed' }, { status: 'removed' })).toBe(false);
    expect(becameRemoved({ status: 'visible' }, { status: 'hidden' })).toBe(false);
    expect(becameRemoved({ status: 'hidden' }, { status: 'visible' })).toBe(false);
    expect(becameRemoved(undefined, { status: 'removed' })).toBe(false);
    expect(becameRemoved({ status: 'visible' }, undefined)).toBe(false);
  });
});
