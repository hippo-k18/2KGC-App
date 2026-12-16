import { describe, expect, it } from 'vitest';

import { describeAction } from './audit-action';
import {
  appRolesIn,
  changeMessage,
  loadHoldersForPanel,
  matchesQuery,
  nextClaims,
  normaliseQuery,
  parseAppRole,
  parseChange,
  rolesOf,
  sameRoles,
  withRole,
  type AppPerson,
} from './app-roles-core';

describe('withRole', () => {
  it('adds the role and keeps attendee first', () => {
    expect(withRole(['attendee'], 'organizer', true)).toEqual(['attendee', 'organizer']);
  });

  it('keeps every other role it is not changing', () => {
    expect(withRole(['attendee', 'reviewer', 'speaker'], 'organizer', true)).toEqual([
      'attendee',
      'reviewer',
      'speaker',
      'organizer',
    ]);
    expect(withRole(['attendee', 'reviewer', 'organizer', 'speaker'], 'organizer', false)).toEqual([
      'attendee',
      'reviewer',
      'speaker',
    ]);
  });

  it('never leaves the list without attendee', () => {
    expect(withRole(['organizer'], 'organizer', false)).toEqual(['attendee']);
    expect(withRole(undefined, 'speaker', false)).toEqual(['attendee']);
    expect(withRole('organizer', 'speaker', true)).toEqual(['attendee', 'speaker']);
  });

  it('is idempotent', () => {
    expect(withRole(['attendee', 'speaker'], 'speaker', true)).toEqual(['attendee', 'speaker']);
    expect(withRole(['attendee'], 'speaker', false)).toEqual(['attendee']);
  });

  it('drops junk entries and duplicates', () => {
    expect(withRole(['attendee', 3, '', 'speaker', 'speaker', null], 'organizer', true)).toEqual([
      'attendee',
      'speaker',
      'organizer',
    ]);
  });
});

describe('nextClaims', () => {
  it('carries every other claim over untouched', () => {
    const claims = {
      registered: true,
      eventId: 'kgc-2027',
      exhibitorStaff: ['acme'],
      roles: ['attendee', 'reviewer'],
    };
    expect(nextClaims(claims, 'organizer', true)).toEqual({
      registered: true,
      eventId: 'kgc-2027',
      exhibitorStaff: ['acme'],
      roles: ['attendee', 'reviewer', 'organizer'],
    });
    // The input is not mutated.
    expect(claims.roles).toEqual(['attendee', 'reviewer']);
  });

  it('does not invent a registered claim', () => {
    expect(nextClaims(undefined, 'speaker', true)).toEqual({ roles: ['attendee', 'speaker'] });
  });
});

describe('parsing', () => {
  it('accepts only organizer and speaker', () => {
    expect(parseAppRole('organizer')).toBe('organizer');
    expect(parseAppRole('speaker')).toBe('speaker');
    expect(parseAppRole('reviewer')).toBeNull();
    expect(parseAppRole('attendee')).toBeNull();
    expect(parseAppRole(undefined)).toBeNull();
  });

  it('reads a button value', () => {
    expect(parseChange('grant:organizer')).toEqual({ role: 'organizer', grant: true });
    expect(parseChange('revoke:speaker')).toEqual({ role: 'speaker', grant: false });
    expect(parseChange('grant:reviewer')).toBeNull();
    expect(parseChange('delete:speaker')).toBeNull();
    expect(parseChange(null)).toBeNull();
  });

  it('needs two letters to search', () => {
    expect(normaliseQuery(' a ')).toBeNull();
    expect(normaliseQuery('  Ada ')).toBe('ada');
    expect(normaliseQuery('x'.repeat(500))).toHaveLength(120);
  });
});

describe('matchesQuery', () => {
  const ada = { name: 'Ada Lovelace', email: 'ada@example.com' };
  it('matches part of a name or address', () => {
    expect(matchesQuery(ada, 'love')).toBe(true);
    expect(matchesQuery(ada, 'example.com')).toBe(true);
    expect(matchesQuery(ada, 'ada lovelace')).toBe(true);
    expect(matchesQuery(ada, 'lovelace ada')).toBe(true);
    expect(matchesQuery(ada, 'grace')).toBe(false);
    expect(matchesQuery({ name: 7, email: undefined }, 'ad')).toBe(false);
  });
});

describe('helpers', () => {
  it('compares roles as sets', () => {
    expect(sameRoles(['attendee', 'speaker'], ['speaker', 'attendee'])).toBe(true);
    expect(sameRoles(['attendee'], ['attendee', 'speaker'])).toBe(false);
    expect(rolesOf('x')).toEqual([]);
    expect(appRolesIn(['attendee', 'speaker', 'organizer'])).toEqual(['organizer', 'speaker']);
  });

  it('says what changed', () => {
    expect(changeMessage('Ada', 'organizer', true)).toBe('Ada is now an Organizer in the app.');
    expect(changeMessage('Ada', 'speaker', false)).toBe('Ada is no longer a Speaker in the app.');
  });

  it('reads the audit entries in words', () => {
    expect(describeAction('appRole.grant')).toBe('Gave a role in the app');
    expect(describeAction('appRole.revoke')).toBe('Took away a role in the app');
  });
});

describe('loadHoldersForPanel (T604 #4)', () => {
  it('passes the list through when Auth answers', async () => {
    const person = { uid: 'u1', name: 'Ada', email: 'ada@example.com' } as unknown as AppPerson;
    expect(await loadHoldersForPanel(async () => [person])).toEqual({ people: [person], failed: false });
  });

  it('turns an Auth failure into a flag for the panel instead of throwing', async () => {
    const seen: unknown[] = [];
    const r = await loadHoldersForPanel(
      async () => {
        throw new Error('auth/internal-error');
      },
      (err) => seen.push(err),
    );
    expect(r).toEqual({ people: [], failed: true });
    expect(seen).toHaveLength(1);
  });
});
