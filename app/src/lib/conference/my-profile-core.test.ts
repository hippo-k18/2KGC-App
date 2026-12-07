import { describe, expect, it } from 'vitest';

import {
  editsFromMyProfile,
  initialsOf,
  MY_PROFILE_FIELDS,
  myProfileFrom,
  parseMyProfile,
  parsePending,
  pendingAfterChange,
  shouldApplyOnSignIn,
} from './my-profile-core';

/** A conference profile with everything a project holds that must never cross. */
const LIVE_USER_DOC = {
  name: 'Ada Lovelace',
  title: 'Engineer',
  company: 'Analytical Co',
  bio: 'Writes programs.',
  interests: ['Knowledge Graphs'],
  social: { linkedin: 'https://www.linkedin.com/in/ada', x: 'https://x.com/ada' },
  photoURL:
    'https://firebasestorage.googleapis.com/v0/b/kgc-conference-app-and-website.firebasestorage.app/o/avatars%2Fu1%2F1700000000000.jpg?alt=media&token=t',
  // Never typed by the person, never allowed across:
  uid: 'reg_live_uid',
  email: 'ada@example.com',
  roles: ['organizer'],
  registered: true,
  registrationId: 'reg_abc',
  qrSecret: 'secret',
  eventId: 'kgc-2027',
  visibleInDirectory: false,
  appOnly: true,
};

describe('My profile isolation', () => {
  it('carries only the typed fields from one conference to the other', () => {
    const my = myProfileFrom({}, LIVE_USER_DOC, 1)!;
    const edits = editsFromMyProfile(my);
    expect(Object.keys(edits).sort()).toEqual([...MY_PROFILE_FIELDS].sort());
    const json = JSON.stringify(edits);
    for (const secret of ['reg_live_uid', 'ada@example.com', 'organizer', 'reg_abc', 'secret', 'firebasestorage']) {
      expect(json).not.toContain(secret);
    }
  });

  it('never passes a photo URL across, even though the picker shows it', () => {
    const my = myProfileFrom({}, LIVE_USER_DOC, 1)!;
    expect(my.photoURL).toContain('firebasestorage');
    expect(editsFromMyProfile(my)).not.toHaveProperty('photoURL');
  });

  it('drops unknown keys from a stored value', () => {
    const parsed = parseMyProfile(JSON.stringify({ name: 'Min', roles: ['organizer'], uid: 'x', email: 'm@x.com' }))!;
    expect(parsed).not.toHaveProperty('roles');
    expect(parsed).not.toHaveProperty('uid');
    expect(parsed).not.toHaveProperty('email');
  });

  it('refuses a profile with no name and a non-https photo', () => {
    expect(parseMyProfile({ title: 'x' })).toBeNull();
    expect(parseMyProfile('not json')).toBeNull();
    expect(parseMyProfile({ name: 'A', photoURL: 'javascript:alert(1)' })?.photoURL).toBeUndefined();
  });

  it('prefers what was just typed over what was stored', () => {
    const my = myProfileFrom({ name: 'Ada L.', linkedin: '' }, LIVE_USER_DOC, 2)!;
    expect(my.name).toBe('Ada L.');
    expect(my.linkedin).toBe('');
    expect(my.x).toBe('https://x.com/ada');
  });
});

describe('pending delivery', () => {
  it('marks every conference the change did not reach', () => {
    expect(pendingAfterChange(['kgc-2027', 'demo'], ['kgc-2027'])).toEqual(['demo']);
    expect(pendingAfterChange(['kgc-2027', 'demo'], [])).toEqual(['kgc-2027', 'demo']);
    expect(pendingAfterChange(['kgc-2027', 'demo'], ['kgc-2027', 'demo'])).toEqual([]);
  });

  it('parses only known conference ids', () => {
    expect(parsePending('["demo","live","demo"]')).toEqual(['demo']);
    expect(parsePending('nope')).toEqual([]);
  });

  it('applies on sign-in when waiting, or when the account was never set up', () => {
    const my = parseMyProfile({ name: 'Chase' });
    expect(shouldApplyOnSignIn('demo', my, ['demo'], { onboarded: true })).toBe(true);
    expect(shouldApplyOnSignIn('demo', my, [], { onboarded: false })).toBe(true);
    expect(shouldApplyOnSignIn('demo', my, ['kgc-2027'], { onboarded: true })).toBe(false);
    expect(shouldApplyOnSignIn('demo', null, ['demo'], { onboarded: false })).toBe(false);
    expect(shouldApplyOnSignIn('demo', my, ['demo'], null)).toBe(false);
  });
});

describe('initials', () => {
  it('takes first and last initials', () => {
    expect(initialsOf('Hartigan Deely')).toBe('HD');
    expect(initialsOf('Min')).toBe('M');
    expect(initialsOf('  ')).toBe('');
  });
});

describe('My profile belongs to one KGC account (T524 finding 1)', () => {
  const p = { name: 'Sam Rivera', title: 'Data engineer', company: '', bio: '', interests: [], linkedin: '', x: '', updatedAt: 1 };
  it('reads back only for the account it was saved under', async () => {
    const { serializeMyProfile, storedMyProfileFor } = await import('./my-profile-core');
    const raw = serializeMyProfile(p, 'uid-a');
    expect(storedMyProfileFor(raw, 'uid-a')?.name).toBe('Sam Rivera');
    expect(storedMyProfileFor(raw, 'uid-b')).toBeNull();
    expect(storedMyProfileFor(raw, null)).toBeNull();
  });
  it('a copy saved before it was keyed belongs to nobody', async () => {
    const { storedMyProfileFor } = await import('./my-profile-core');
    expect(storedMyProfileFor(JSON.stringify(p), 'uid-a')).toBeNull();
    expect(storedMyProfileFor('not json', 'uid-a')).toBeNull();
  });
});
