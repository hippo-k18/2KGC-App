import { describe, expect, it } from 'vitest';

import { INTERESTS } from '@kgc/shared';

import { directoryEntryFields } from './directory-entry-core';

const UID = 'abcDEF123';
const OWN = `https://firebasestorage.googleapis.com/v0/b/kgc-conference-app-and-website.firebasestorage.app/o/avatars%2F${UID}%2F1764806400000.jpg?alt=media&token=abc-123`;

describe('directoryEntryFields', () => {
  it('carries every field, the photo included, so a save never drops one', () => {
    expect(
      directoryEntryFields(UID, 'kgc-2027', {
        name: ' Ada ',
        title: 'CDO',
        company: 'Fernway',
        interests: ['Knowledge Graphs'],
        photoURL: OWN,
      }),
    ).toEqual({
      eventId: 'kgc-2027',
      uid: UID,
      name: 'Ada',
      title: 'CDO',
      company: 'Fernway',
      interests: ['Knowledge Graphs'],
      photoURL: OWN,
    });
  });

  it('leaves out a photo the rules would refuse, and empty strings', () => {
    const out = directoryEntryFields(UID, 'e', {
      name: '',
      title: '  ',
      photoURL: 'https://firebasestorage.googleapis.com/v0/b/other/o/x.jpg?alt=media&token=1',
    });
    expect(out).toEqual({
      eventId: 'e',
      uid: UID,
      name: 'Attendee',
      interests: [],
    });
  });

  it("never lists someone else's photo as yours", () => {
    expect(directoryEntryFields('other', 'e', { name: 'B', photoURL: OWN })).not.toHaveProperty(
      'photoURL',
    );
  });

  it('bounds what the rules bound', () => {
    const out = directoryEntryFields(UID, 'e', {
      name: 'x'.repeat(200),
      interests: INTERESTS.map((i) => i.label),
    });
    expect((out.name as string).length).toBe(120);
    expect((out.interests as string[]).length).toBe(20);
  });

  it('writes interests in the current labels', () => {
    const out = directoryEntryFields(UID, 'e', { name: 'A', interests: ['Health Care', 'EU Projects', 'Nonsense'] });
    expect(out.interests).toEqual(['Healthcare & Life Sciences', 'Government & Public Sector']);
  });

  it('no longer writes the avatar style, even from an old profile', () => {
    const old = { name: 'A', avatarVariant: 3 } as Parameters<typeof directoryEntryFields>[2];
    expect(directoryEntryFields(UID, 'e', old)).not.toHaveProperty('avatarVariant');
  });
  it('carries LinkedIn and X, so a save or a photo change keeps them on the listing (T509)', () => {
    const social = { linkedin: 'https://www.linkedin.com/in/ada-l', x: 'https://x.com/ada_l' };
    expect(directoryEntryFields(UID, 'e', { name: 'A', social }).social).toEqual(social);
  });

  it('leaves out a link the rules would refuse, and the key when none is left', () => {
    const out = directoryEntryFields(UID, 'e', {
      name: 'A',
      social: { linkedin: 'https://www.linkedin.com@evil.example/in/a', x: 'https://x.com/ada_l', github: 'g' },
    });
    expect(out.social).toEqual({ x: 'https://x.com/ada_l' });
    expect(directoryEntryFields(UID, 'e', { name: 'A', social: { linkedin: 'javascript:alert(1)' } })).not.toHaveProperty('social');
    expect(directoryEntryFields(UID, 'e', { name: 'A' })).not.toHaveProperty('social');
  });
});
