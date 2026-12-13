import { describe, expect, it } from 'vitest';

import { applyMute, isMutedAnywhere, muteScopeLabel, readMute, toChatRows } from './session-chat-core';

describe('session chat mutes (T555)', () => {
  it('mutes in one session, then another, without duplicates', () => {
    let m = applyMute(null, { kind: 'mute', scope: 'session', sessionId: 's2' });
    m = applyMute(m, { kind: 'mute', scope: 'session', sessionId: 's1' });
    m = applyMute(m, { kind: 'mute', scope: 'session', sessionId: 's2' });
    expect(m).toEqual({ all: false, sessions: ['s1', 's2'] });
  });

  it('unmuting one session takes that entry out and leaves the rest', () => {
    const m = applyMute({ all: false, sessions: ['s1', 's2'] }, { kind: 'unmute', scope: 'session', sessionId: 's1' });
    expect(m).toEqual({ all: false, sessions: ['s2'] });
  });

  it('muting everywhere keeps the single-session entries', () => {
    expect(applyMute({ all: false, sessions: ['s1'] }, { kind: 'mute', scope: 'all' })).toEqual({
      all: true,
      sessions: ['s1'],
    });
  });

  it('unmuting everywhere clears both fields, so the write can never leave a stale entry', () => {
    const m = applyMute({ all: true, sessions: ['s1', 's2'] }, { kind: 'unmute', scope: 'all' });
    expect(m).toEqual({ all: false, sessions: [] });
    expect(isMutedAnywhere(m)).toBe(false);
  });

  it('reads an odd stored document as not muted', () => {
    expect(readMute(null)).toEqual({ all: false, sessions: [] });
    expect(readMute({ all: 'yes', sessions: 'x' })).toEqual({ all: false, sessions: [] });
    expect(readMute({ all: true, sessions: ['a', 'a', 3, ''] })).toEqual({ all: true, sessions: ['a'] });
  });

  it('labels the scope', () => {
    const titles = new Map([['s1', 'Opening keynote']]);
    expect(muteScopeLabel({ all: true, sessions: ['s1'] }, titles)).toBe('Every session');
    expect(muteScopeLabel({ all: false, sessions: ['s1', 'gone'] }, titles)).toBe('Opening keynote, gone');
  });
});

describe('chat rows (T555)', () => {
  const at = (iso: string) => ({ toDate: () => new Date(iso) });

  it('sorts newest first, resolves names and carries the mute state', () => {
    const rows = toChatRows(
      [
        { id: 'a', data: { authorId: 'u1', body: 'first', hidden: false, createdAt: at('2027-05-03T14:00:00Z') } },
        {
          id: 'b',
          data: {
            authorId: 'u2',
            body: 'second',
            hidden: true,
            badge: 'speaker',
            createdAt: at('2027-05-03T14:01:00Z'),
            hiddenAt: at('2027-05-03T14:02:00Z'),
            hiddenBy: 'mod@example.com',
          },
        },
        { id: 'c', data: { authorId: 'u3', body: 'third', badge: 'boss', createdAt: at('2027-05-03T14:00:30Z') } },
      ],
      new Map([
        ['u1', 'Ada'],
        ['u2', 'Grace'],
      ]),
      new Map([
        ['u1', { all: false, sessions: ['s1'] }],
        ['u3', { all: true, sessions: [] }],
      ]),
      's1',
    );
    expect(rows.map((r) => r.id)).toEqual(['b', 'c', 'a']);
    expect(rows[0]).toMatchObject({ authorName: 'Grace', badge: 'speaker', hidden: true, hiddenBy: 'mod@example.com' });
    expect(rows[1]).toMatchObject({ authorName: 'u3', badge: null, hidden: false, mutedAll: true, mutedHere: false });
    expect(rows[2]).toMatchObject({ authorName: 'Ada', mutedHere: true, mutedAll: false });
  });
});
