import { describe, expect, it } from 'vitest';

import { decideIncoming, liveActivityPath } from './pending-link-core';

describe('liveActivityPath', () => {
  it('reads every shape the router hands over', () => {
    expect(liveActivityPath('kgc://agenda/dx-s12')).toBe('/agenda/dx-s12');
    expect(liveActivityPath('/agenda/abc123')).toBe('/agenda/abc123');
    expect(liveActivityPath('agenda/abc123/')).toBe('/agenda/abc123');
    expect(liveActivityPath('kgc://agenda/abc?x=1')).toBe('/agenda/abc');
    expect(liveActivityPath('kgc://agenda')).toBe('/agenda');
  });

  it('leaves other links alone', () => {
    expect(liveActivityPath('kgc://messages/abc')).toBeNull();
    expect(liveActivityPath('https://www.knowledgegraph.tech/agenda/abc')).toBeNull();
    expect(liveActivityPath('/home')).toBeNull();
    expect(liveActivityPath('kgc://?feedbackTest=1')).toBeNull();
  });

  it('refuses ids that are not plain session ids', () => {
    expect(liveActivityPath('kgc://agenda/a/b')).toBeNull();
    expect(liveActivityPath('kgc://agenda/%2F..%2Fx')).toBeNull();
    expect(liveActivityPath('kgc://agenda/%E0%A4%A')).toBeNull();
    expect(liveActivityPath(`kgc://agenda/${'a'.repeat(129)}`)).toBeNull();
  });
});

describe('decideIncoming', () => {
  it('queues a cold-start tap and sends the router to the index', () => {
    expect(decideIncoming({ path: 'kgc://agenda/s1', initial: true, appReady: false })).toEqual({
      kind: 'queue',
      target: '/agenda/s1',
      routeTo: '/',
    });
  });

  it('queues a tap while the entry is showing, and stays put', () => {
    expect(decideIncoming({ path: 'kgc://agenda/s1', initial: false, appReady: false })).toEqual({
      kind: 'queue',
      target: '/agenda/s1',
      routeTo: null,
    });
  });

  it('passes a tap straight through once the tabs are showing', () => {
    expect(decideIncoming({ path: 'kgc://agenda/s1', initial: false, appReady: true })).toEqual({ kind: 'pass' });
  });

  it('never touches other links', () => {
    expect(decideIncoming({ path: '/messages', initial: true, appReady: false })).toEqual({ kind: 'pass' });
  });
});
