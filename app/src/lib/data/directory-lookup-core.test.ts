import { describe, expect, it } from 'vitest';

import { LOOKUP_TTL_MS, uidsToFetch } from './directory-lookup-core';

describe('uidsToFetch', () => {
  const now = 1_000_000_000;

  it('asks once for each uid it does not hold', () => {
    expect(uidsToFetch(['a', 'b', 'a', '', null, undefined], new Map(), new Set(), now)).toEqual(['a', 'b']);
  });

  it('skips what is held and fresh, and what is already on the way', () => {
    const held = new Map([['a', { at: now - 1000 }]]);
    expect(uidsToFetch(['a', 'b', 'c'], held, new Set(['b']), now)).toEqual(['c']);
  });

  it('reads a stale answer again', () => {
    const held = new Map([['a', { at: now - LOOKUP_TTL_MS }]]);
    expect(uidsToFetch(['a'], held, new Set(), now)).toEqual(['a']);
  });

  it('leaves out what the caller says to skip', () => {
    expect(uidsToFetch(['demo-u-01', 'b'], new Map(), new Set(), now, (u) => u.startsWith('demo-'))).toEqual(['b']);
  });
});
