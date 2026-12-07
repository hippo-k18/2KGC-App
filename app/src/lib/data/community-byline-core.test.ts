import { describe, expect, it } from 'vitest';

import { resolveAuthor, roleLine, timeLine } from '@/lib/data/community-byline-core';

const listed = new Map([
  ['u-other', { uid: 'u-other', name: 'Ada Lovelace', title: 'Engineer', company: 'Analytical Co' }],
  ['u-me', { uid: 'u-me', name: 'Old Name', title: 'Old title', company: 'Old Co', photoURL: 'https://x/old.jpg' }],
]);

describe('community bylines (T541)', () => {
  it('names my post from my profile, with the same fields as anybody else', () => {
    const me = resolveAuthor('u-me', { uid: 'u-me', profile: { name: 'Hart', title: 'Organizer', company: 'KGC' } }, listed)!;
    const other = resolveAuthor('u-other', { uid: 'u-me', profile: null }, listed)!;
    expect(Object.keys(me).sort()).toEqual(Object.keys(other).sort());
    expect(me).toMatchObject({ name: 'Hart', title: 'Organizer', company: 'KGC', isMe: true });
    expect(other).toMatchObject({ name: 'Ada Lovelace', isMe: false });
    // The photo comes from the directory when the profile has none.
    expect(me.photoURL).toBe('https://x/old.jpg');
  });

  it('still names me when I am not in the directory', () => {
    const me = resolveAuthor('u-new', { uid: 'u-new', profile: { name: 'New Person', company: 'Acme' } }, listed);
    expect(me).toMatchObject({ name: 'New Person', company: 'Acme', isMe: true });
  });

  it('leaves someone unlisted unnamed, and names a deleted account', () => {
    expect(resolveAuthor('u-hidden', null, listed)).toBeUndefined();
    expect(resolveAuthor('deleted-user', null, listed)?.name).toBe('Deleted user');
  });

  it('prints title and company, either alone, or nothing', () => {
    expect(roleLine({ title: 'Engineer', company: 'Acme' })).toBe('Engineer, Acme');
    expect(roleLine({ company: 'Acme' })).toBe('Acme');
    expect(roleLine({ title: ' ' })).toBe('');
    expect(roleLine(undefined)).toBe('');
  });

  it('says Sending while the write is on its way, then the time', () => {
    expect(timeLine('just now', true)).toBe('Sending…');
    expect(timeLine('2 hours ago', false)).toBe('2 hours ago');
  });
});
