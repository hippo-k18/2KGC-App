import {
  APP_CONTENT_DEFAULTS,
  APP_CONTENT_MODES,
  APP_CONTENT_SECTIONS,
  EVENT_ID,
  appContentFromDoc,
  resolveAppContentSources,
} from '@kgc/shared';
import { describe, expect, it } from 'vitest';

import { chooseCommunity, chooseSource, withFallback } from '@/lib/data/fixture-fallback-core';

/**
 * The remote switch (T503): `settings/appContent` as the app receives it.
 * Whatever arrives, every section resolves to a valid mode, and one bad value
 * cannot move the others.
 */
const doc = (sources: unknown) => ({ eventId: EVENT_ID, key: 'appContent', values: { sources } });

describe('appContentFromDoc', () => {
  it('uses the defaults when the document is missing or unreadable', () => {
    expect(appContentFromDoc(null)).toEqual(APP_CONTENT_DEFAULTS);
    expect(appContentFromDoc(undefined)).toEqual(APP_CONTENT_DEFAULTS);
    expect(appContentFromDoc('nonsense')).toEqual(APP_CONTENT_DEFAULTS);
    expect(appContentFromDoc({ eventId: EVENT_ID })).toEqual(APP_CONTENT_DEFAULTS);
    expect(appContentFromDoc({ eventId: EVENT_ID, values: null })).toEqual(APP_CONTENT_DEFAULTS);
  });

  it('defaults the programme, people and community to sample, and the venue to auto', () => {
    expect(APP_CONTENT_DEFAULTS).toEqual({
      sessions: 'sample',
      tracks: 'sample',
      speakers: 'sample',
      sponsors: 'sample',
      exhibitors: 'sample',
      directory: 'sample',
      community: 'sample',
      venue: 'auto',
    });
  });

  it('reads each mode for each section', () => {
    for (const mode of APP_CONTENT_MODES) {
      for (const section of APP_CONTENT_SECTIONS) {
        const out = appContentFromDoc(doc({ [section]: mode }));
        expect(out[section], `${section}=${mode}`).toBe(mode);
        for (const other of APP_CONTENT_SECTIONS) {
          if (other !== section) expect(out[other]).toBe(APP_CONTENT_DEFAULTS[other]);
        }
      }
    }
  });

  it('falls back per section on a bad value, leaving the good ones', () => {
    const out = appContentFromDoc(
      doc({ sessions: 'real', tracks: 'fixture', speakers: 3, sponsors: null, community: 'REAL', venue: 'real' }),
    );
    expect(out.sessions).toBe('real');
    expect(out.venue).toBe('real');
    expect(out.tracks).toBe(APP_CONTENT_DEFAULTS.tracks);
    expect(out.speakers).toBe(APP_CONTENT_DEFAULTS.speakers);
    expect(out.sponsors).toBe(APP_CONTENT_DEFAULTS.sponsors);
    expect(out.community).toBe(APP_CONTENT_DEFAULTS.community);
  });

  it('ignores unknown sections and a sources value that is not a map', () => {
    expect(appContentFromDoc(doc({ messages: 'real' }))).toEqual(APP_CONTENT_DEFAULTS);
    expect(appContentFromDoc(doc(['real']))).toEqual(APP_CONTENT_DEFAULTS);
    expect(appContentFromDoc(doc('real'))).toEqual(APP_CONTENT_DEFAULTS);
  });

  it('ignores a document written for another event', () => {
    expect(appContentFromDoc({ eventId: 'kgc-2026', values: { sources: { sessions: 'real' } } })).toEqual(
      APP_CONTENT_DEFAULTS,
    );
  });

  it('accepts a bare sources map, as hand-edited in the console', () => {
    expect(appContentFromDoc({ sources: { community: 'auto' } }).community).toBe('auto');
  });

  it('never hands back the shared defaults object itself', () => {
    const out = resolveAppContentSources(undefined);
    out.sessions = 'real';
    expect(APP_CONTENT_DEFAULTS.sessions).toBe('sample');
  });
});

describe('each mode, end to end through the section switch', () => {
  const SAMPLE = [{ id: 'demo-s-1' }, { id: 'demo-s-2' }];
  const ONE_REAL = [{ id: 'real-1' }];

  it('sample: the sample programme only, even with one real session live', () => {
    const modes = appContentFromDoc(null);
    expect(withFallback('sessions', ONE_REAL, 'ready', SAMPLE, modes)).toEqual({ data: SAMPLE, isFixture: true });
  });

  it('auto: the one real session replaces the sample; an empty collection does not', () => {
    const modes = appContentFromDoc(doc({ sessions: 'auto' }));
    expect(withFallback('sessions', ONE_REAL, 'ready', SAMPLE, modes)).toEqual({ data: ONE_REAL, isFixture: false });
    expect(withFallback('sessions', [], 'ready', SAMPLE, modes)).toEqual({ data: SAMPLE, isFixture: true });
  });

  it('real: never the sample, even when empty', () => {
    const modes = appContentFromDoc(doc({ sessions: 'real' }));
    expect(withFallback('sessions', [], 'ready', SAMPLE, modes)).toEqual({ data: [], isFixture: false });
    expect(chooseSource(modes.sessions, null, 'loading', SAMPLE)).toEqual({ data: null, isFixture: false });
  });
});

describe('chooseCommunity', () => {
  const SAMPLE = [{ id: 'demo-post-1' }, { id: 'demo-post-2' }];
  const REAL = [{ id: 'abc' }];

  it('sample: real posts are never hidden, they sit above the sample topics', () => {
    expect(chooseCommunity('sample', REAL, 'ready', SAMPLE)).toEqual({
      data: [...REAL, ...SAMPLE],
      hasSample: true,
      hasReal: true,
    });
  });

  it('sample: a new post appears at the top, above every sample topic', () => {
    // The live query is newest first, so a just-posted topic is REAL[0].
    const NEW = { id: 'justPosted' };
    const board = chooseCommunity('sample', [NEW, ...REAL], 'ready', SAMPLE).data!;
    expect(board[0]).toBe(NEW);
    expect(board.slice(0, 2).every((p) => !p.id.startsWith('demo-'))).toBe(true);
    expect(board.slice(2)).toEqual(SAMPLE);
  });

  it('sample: the sample covers a loading or failed read, and an empty board', () => {
    expect(chooseCommunity('sample', null, 'loading', SAMPLE).data).toEqual(SAMPLE);
    expect(chooseCommunity('sample', null, 'error', SAMPLE).data).toEqual(SAMPLE);
    expect(chooseCommunity('sample', [], 'ready', SAMPLE)).toEqual({ data: SAMPLE, hasSample: true, hasReal: false });
  });

  it('never hides a real post in any mode once the read is ready', () => {
    for (const mode of ['sample', 'auto', 'real'] as const) {
      const data = chooseCommunity(mode, REAL, 'ready', SAMPLE).data!;
      for (const p of REAL) expect(data, mode).toContain(p);
    }
  });

  it('auto: real posts above the sample ones', () => {
    expect(chooseCommunity('auto', REAL, 'ready', SAMPLE)).toEqual({
      data: [...REAL, ...SAMPLE],
      hasSample: true,
      hasReal: true,
    });
    expect(chooseCommunity('auto', [], 'ready', SAMPLE).data).toEqual(SAMPLE);
  });

  it('auto: no sample flash while loading and none behind a failed read', () => {
    expect(chooseCommunity('auto', null, 'loading', SAMPLE).data).toBeNull();
    expect(chooseCommunity('auto', null, 'error', SAMPLE).data).toBeNull();
  });

  it('real: only the real posts', () => {
    expect(chooseCommunity('real', REAL, 'ready', SAMPLE)).toEqual({ data: REAL, hasSample: false, hasReal: true });
    expect(chooseCommunity('real', [], 'ready', SAMPLE).data).toEqual([]);
  });
});
