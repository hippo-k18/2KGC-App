import { describe, expect, it } from 'vitest';

import { canMessagePerson, directMessageRoute } from './dm-core';

describe('Message routing (T509)', () => {
  it('opens the real 1:1 thread for a real person', () => {
    const r = directMessageRoute('me1', 'them2');
    expect(r).toEqual({
      pathname: '/messages/[threadId]',
      params: { threadId: 'me1_them2', to: 'them2' },
      sample: false,
    });
    // The same conversation from either side.
    expect(directMessageRoute('them2', 'me1').params.threadId).toBe('me1_them2');
  });

  it('opens an on-phone conversation for a sample person', () => {
    const r = directMessageRoute('me1', 'demo-u-01');
    expect(r.sample).toBe(true);
    expect(r.params.to).toBe('demo-u-01');
  });

  it('offers Message to a real person only with messaging on and no block', () => {
    const base = { me: 'me1', other: 'them2', messagingEnabled: true, blocked: false };
    expect(canMessagePerson(base)).toBe(true);
    expect(canMessagePerson({ ...base, messagingEnabled: false })).toBe(false);
    expect(canMessagePerson({ ...base, blocked: true })).toBe(false);
  });

  it('always offers Message to a sample person, since nothing leaves the phone', () => {
    expect(canMessagePerson({ me: 'me1', other: 'demo-u-01', messagingEnabled: false, blocked: false })).toBe(true);
  });

  it('never offers Message to yourself or when signed out', () => {
    expect(canMessagePerson({ me: 'me1', other: 'me1', messagingEnabled: true, blocked: false })).toBe(false);
    expect(canMessagePerson({ me: undefined, other: 'them2', messagingEnabled: true, blocked: false })).toBe(false);
  });
});
