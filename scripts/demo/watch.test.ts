import {
  COLLECTIONS,
  EVENT_ID,
  SUBCOLLECTIONS,
  WATCH_RECORDING_DOC,
  WATCH_STREAM_DOC,
  mayWatch,
  parseStreamSource,
  recordingWindow,
  type SessionRecordingDoc,
  type SessionStreamDoc,
} from '@kgc/shared';
import { describe, expect, it } from 'vitest';

import { groupWatchable, playableUrl, recordingPanel, streamPanel } from '../../app/src/lib/data/watch-core';
import { buildDemoPlan } from './plan';
import {
  DEMO_WATCH_LINKS,
  STREAM_LINK_BY_SESSION,
  planWatchClock,
  sessionZoomPath,
  staleWatchPaths,
  watchFlagsAt,
  watchPath,
  type WatchClockEntry,
} from './watch';

const ORIGIN = 'https://www.knowledgegraph.tech';
// Sunday 15:20 in New York: an anchored reset puts the 10:00 block at 15:00.
const NOW = new Date('2026-12-06T20:20:00Z');
const MIN = 60_000;
const plan = buildDemoPlan({ now: NOW, photoOrigin: ORIGIN, anchorNow: true });
type Plan = typeof plan;
const get = (p: Plan, path: string) => p.writes.find((w) => w.path === path)?.data as Record<string, any>;
const session = (p: Plan, id: string) => get(p, `${COLLECTIONS.sessions}/${id}`);
const watchDocs = (p: Plan) => p.writes.filter((w) => w.path.includes(`/${SUBCOLLECTIONS.watch}/`));

const TALKS = ['dx-s-202', 'dx-s-203', 'dx-s-204', 'dx-s-205', 'dx-s-206', 'dx-s-207', 'dx-s-209', 'dx-s-210', 'dx-s-211', 'dx-s-212', 'dx-s-213'];
const SOCIAL = ['dx-s-201', 'dx-s-208', 'dx-s-214'];
/** The talks on the two days before today (T550): a recording each, no stream. */
const PAST_TALKS = [
  'dx-s-002', 'dx-s-003', 'dx-s-004', 'dx-s-005',
  'dx-s-102', 'dx-s-103', 'dx-s-104', 'dx-s-105', 'dx-s-106', 'dx-s-107', 'dx-s-109', 'dx-s-110', 'dx-s-111', 'dx-s-112', 'dx-s-113',
];

/** The keys `saveStreamAction` writes (watch-actions.ts), `videoId` only when parsed. */
const STREAM_KEYS = ['allowedTicketTypes', 'embedUrl', 'embeddable', 'eventId', 'provider', 'sessionId', 'source', 'state', 'updatedAt', 'watchUrl'];
const RECORDING_KEYS = ['allowedTicketTypes', 'embedUrl', 'embeddable', 'eventId', 'provider', 'sessionId', 'source', 'title', 'updatedAt', 'watchUrl'];
const WATCH_FLAGS = ['streamState', 'streamProvider', 'hasRecording', 'watchRestricted', 'streamTicketTypes', 'recordingTicketTypes', 'recordingUntil'];

/** What alive.ts caches after reading today's sessions from a seeded plan. */
function clockFrom(p: Plan): Record<string, WatchClockEntry> {
  return Object.fromEntries(
    p.watch.sessions.map((id) => {
      const s = session(p, id);
      return [id, { startsAtMs: s.startsAt.getTime(), endsAtMs: s.endsAt.getTime(), streamState: s.streamState, hasRecording: s.hasRecording === true }];
    }),
  );
}

describe('watchFlagsAt', () => {
  const start = Date.UTC(2026, 11, 6, 15);
  const end = start + 45 * MIN;
  it('is scheduled before, live during, ended with the recording up after', () => {
    expect(watchFlagsAt(start, end, start - 1)).toEqual({ streamState: 'scheduled', hasRecording: false });
    expect(watchFlagsAt(start, end, start)).toEqual({ streamState: 'live', hasRecording: false });
    expect(watchFlagsAt(start, end, end - 1)).toEqual({ streamState: 'live', hasRecording: false });
    expect(watchFlagsAt(start, end, end)).toEqual({ streamState: 'ended', hasRecording: true });
    expect(watchFlagsAt(start, end, end + 10 * 60 * MIN)).toEqual({ streamState: 'ended', hasRecording: true });
  });
});

describe('demo watch links after an anchored reset', () => {
  it('gives every talk today a stream and a recording, and no social slot either', () => {
    expect(plan.watch.sessions).toEqual(TALKS);
    for (const id of TALKS) {
      expect(get(plan, watchPath(id, WATCH_STREAM_DOC))).toBeDefined();
      expect(get(plan, watchPath(id, WATCH_RECORDING_DOC))).toBeDefined();
      expect(session(plan, id).day).toBe(plan.days[2]);
    }
    for (const id of SOCIAL) {
      expect(get(plan, watchPath(id, WATCH_STREAM_DOC))).toBeUndefined();
      expect(get(plan, watchPath(id, WATCH_RECORDING_DOC))).toBeUndefined();
      for (const f of WATCH_FLAGS) expect(session(plan, id)[f]).toBeUndefined();
    }
    expect(watchDocs(plan)).toHaveLength(TALKS.length * 2 + PAST_TALKS.length);
  });

  it('gives earlier days\' talks their recording only, already up, and nothing to stream (T550)', () => {
    expect([...plan.watch.recordings].sort()).toEqual([...PAST_TALKS].sort());
    for (const id of PAST_TALKS) {
      const s = session(plan, id);
      expect(s.hasRecording).toBe(true);
      expect(s.streamState).toBeUndefined();
      expect(s.streamProvider).toBeUndefined();
      expect(get(plan, watchPath(id, WATCH_STREAM_DOC))).toBeUndefined();
      const rec = get(plan, watchPath(id, WATCH_RECORDING_DOC));
      expect(Object.keys(rec).sort()).toEqual([...RECORDING_KEYS, 'videoId'].sort());
      expect(['youtube', 'vimeo']).toContain(rec.provider);
      expect(s.endsAt.getTime()).toBeLessThan(NOW.getTime());
    }
    const providers = new Set(PAST_TALKS.map((id) => get(plan, watchPath(id, WATCH_RECORDING_DOC)).provider));
    expect(providers).toEqual(new Set(['youtube', 'vimeo']));
    // Later days have nothing yet.
    for (const w of watchDocs(plan)) {
      const id = w.path.split('/')[1];
      expect(TALKS.includes(id) || PAST_TALKS.includes(id), id).toBe(true);
    }
  });

  it('puts the Zoom join in the server-only sessionZoom, never in a client document (T540)', () => {
    const zoomJoins = plan.writes.filter((w) => w.path.startsWith(`${COLLECTIONS.sessionZoom}/`));
    expect(zoomJoins.map((w) => w.path)).toEqual([sessionZoomPath('dx-s-204')]);
    expect(zoomJoins[0].data).toMatchObject({ eventId: EVENT_ID, sessionId: 'dx-s-204', meetingNumber: null, joinUrl: 'https://zoom.us/test' });
    expect(JSON.stringify(get(plan, watchPath('dx-s-204', WATCH_STREAM_DOC)))).not.toMatch(/pwd=|passcode/i);
    for (const id of TALKS) {
      expect(session(plan, id).streamProvider).toBe(get(plan, watchPath(id, WATCH_STREAM_DOC)).provider);
    }
  });

  it('stamps the state at seed time: the 10:00 block live, the keynote ended, the rest scheduled', () => {
    expect(plan.watch.live).toEqual(['dx-s-203', 'dx-s-204', 'dx-s-205']);
    expect(plan.watch.ended).toEqual(['dx-s-202']);
    expect(plan.watch.scheduled).toEqual(TALKS.slice(4));
    for (const id of TALKS) {
      const s = session(plan, id);
      const want = watchFlagsAt(s.startsAt.getTime(), s.endsAt.getTime(), NOW.getTime());
      expect(s.streamState).toBe(want.streamState);
      expect(get(plan, watchPath(id, WATCH_STREAM_DOC)).state).toBe(want.streamState);
      // `true` or absent, as stampSession() writes it; never `false`.
      expect(s.hasRecording).toBe(want.hasRecording ? true : undefined);
    }
  });

  it('uses YouTube, Vimeo and the Zoom handoff, through the dashboard parser', () => {
    const provider = (id: string, doc: string) => get(plan, watchPath(id, doc)).provider;
    expect(provider('dx-s-205', WATCH_STREAM_DOC)).toBe('youtube');
    expect(provider('dx-s-203', WATCH_STREAM_DOC)).toBe('youtube');
    expect(provider('dx-s-204', WATCH_STREAM_DOC)).toBe('zoom');
    expect(provider('dx-s-202', WATCH_RECORDING_DOC)).toBe('vimeo');
    // Zoom is only ever a stream.
    expect(provider('dx-s-204', WATCH_RECORDING_DOC)).toBe('vimeo');
    const used = new Set(watchDocs(plan).map((w) => (w.data as any).provider));
    expect(used).toEqual(new Set(['youtube', 'vimeo', 'zoom']));
    for (const id of TALKS) expect(provider(id, WATCH_RECORDING_DOC)).not.toBe('zoom');

    for (const w of watchDocs(plan)) {
      const d = w.data as Record<string, any>;
      const parsed = parseStreamSource(d.provider, d.source);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      const override = w.path.endsWith(`/${WATCH_STREAM_DOC}`) ? STREAM_LINK_BY_SESSION[d.sessionId] : undefined;
      expect(d.source).toBe(override ?? DEMO_WATCH_LINKS[d.provider as keyof typeof DEMO_WATCH_LINKS]);
      expect(d.watchUrl).toBe(parsed.value.watchUrl);
      expect(d.embedUrl).toBe(parsed.value.embedUrl);
      expect(d.embeddable).toBe(parsed.value.embeddable);
      expect(d.videoId).toBe(parsed.value.videoId);
      expect(playableUrl(d.watchUrl)).toBe(d.watchUrl);
    }
  });

  it('writes exactly the dashboard shape, open to every ticket and never closed', () => {
    for (const id of TALKS) {
      const st = get(plan, watchPath(id, WATCH_STREAM_DOC)) as SessionStreamDoc & Record<string, any>;
      expect(Object.keys(st).filter((k) => k !== 'videoId').sort()).toEqual(STREAM_KEYS);
      expect(st.eventId).toBe(EVENT_ID);
      expect(st.sessionId).toBe(id);
      expect(st.allowedTicketTypes).toEqual([]);
      expect(st.updatedAt).toBeInstanceOf(Date);
      expect(mayWatch(st, 'Demo pass')).toBe(true);
      expect('videoId' in st).toBe(st.provider !== 'zoom');

      const rec = get(plan, watchPath(id, WATCH_RECORDING_DOC)) as SessionRecordingDoc & Record<string, any>;
      expect(Object.keys(rec).filter((k) => k !== 'videoId').sort()).toEqual(RECORDING_KEYS);
      expect(rec.title).toBe(session(plan, id).title);
      expect(rec.allowedTicketTypes).toEqual([]);
      expect(rec.availableFrom).toBeUndefined();
      expect(rec.availableUntil).toBeUndefined();
      expect(recordingWindow({ availableFromMs: null, availableUntilMs: null }, NOW.getTime())).toBe('available');

      const s = session(plan, id);
      for (const f of ['watchRestricted', 'streamTicketTypes', 'recordingTicketTypes', 'recordingUntil']) {
        expect(s[f]).toBeUndefined();
      }
    }
  });

  it('gives the app a player for YouTube and Vimeo, a Join in Zoom button, and the lists', () => {
    const panel = (id: string) => {
      const d = get(plan, watchPath(id, WATCH_STREAM_DOC));
      return streamPanel({
        outcome: 'ready',
        stream: { ...d, providerLabel: { youtube: 'YouTube', vimeo: 'Vimeo', zoom: 'Zoom' }[d.provider as string]! } as never,
        stateHint: session(plan, id).streamState,
        allowed: [],
        myTicketType: 'Demo pass',
        startsAt: { day: 'Sun 6 Dec', time: '4:00 PM' },
        hasRecording: session(plan, id).hasRecording === true,
      })!;
    };
    expect(panel('dx-s-205').embedUrl).toBe('https://www.youtube.com/embed/M7lc1UVf-VE');
    expect(panel('dx-s-203').embedUrl).toBe('https://www.youtube.com/embed/W2R83qKWSfo');
    const zoom = panel('dx-s-204');
    expect(zoom.embedUrl).toBeNull();
    expect(zoom.openUrl).toBe('https://zoom.us/test');
    expect(zoom.openLabel).toBe('Join in Zoom');
    expect(zoom.live).toBe(true);
    expect(panel('dx-s-206').title).toBe('Streaming later');
    expect(panel('dx-s-202').message).toBe('The live stream has finished. The recording is below.');

    const d = get(plan, watchPath('dx-s-202', WATCH_RECORDING_DOC));
    const rec = recordingPanel({
      outcome: 'ready',
      recording: { ...d, providerLabel: 'Vimeo' } as never,
      exists: session(plan, 'dx-s-202').hasRecording === true,
      allowed: [],
      myTicketType: 'Demo pass',
      nowMs: NOW.getTime(),
    })!;
    expect(rec.embedUrl).toBe('https://player.vimeo.com/video/76979871');
    expect(rec.barred).toBe(false);

    const lists = groupWatchable(TALKS.map((id) => {
        const s = session(plan, id);
        return { id, streamState: s.streamState, hasRecording: s.hasRecording, startsAtLocal: s.startsAtLocal, roomName: s.roomName };
      }), 'Demo pass', true, NOW.getTime());
    expect(lists.live.map((e) => e.item.id).sort()).toEqual(plan.watch.live);
    expect(lists.upcoming.map((e) => e.item.id).sort()).toEqual(plan.watch.scheduled);
    expect(lists.recordings.map((e) => e.item.id)).toEqual(['dx-s-202']);
  });
});

describe('a nightly --no-anchor reset', () => {
  // 03:00 in New York.
  const night = buildDemoPlan({ now: new Date('2026-12-06T08:00:00Z'), photoOrigin: ORIGIN });

  it('still writes every link, all scheduled', () => {
    expect(night.watch.sessions).toEqual(TALKS);
    expect(night.watch.scheduled).toEqual(TALKS);
    expect(watchDocs(night)).toHaveLength(TALKS.length * 2 + PAST_TALKS.length);
  });

  it('is moved along by the alive clock through the day, two documents per change', () => {
    const clock = clockFrom(night);
    expect(planWatchClock(clock, Date.parse('2026-12-06T08:00:00Z'))).toEqual([]);

    // 10:20 local: the 10:00 block goes live, the keynote is over.
    const at1020 = Date.parse('2026-12-06T15:20:00Z');
    const changes = planWatchClock(clock, at1020);
    expect(changes.map((c) => [c.sessionId, c.to.streamState])).toEqual([
      ['dx-s-202', 'ended'],
      ['dx-s-203', 'live'],
      ['dx-s-204', 'live'],
      ['dx-s-205', 'live'],
    ]);
    expect(changes[0].to.hasRecording).toBe(true);
    for (const c of changes) Object.assign(clock[c.sessionId], c.to);
    // Applied: the next minute is idle.
    expect(planWatchClock(clock, at1020 + MIN)).toEqual([]);

    // 10:45: the two talks end, the workshop runs on.
    const at1045 = planWatchClock(clock, Date.parse('2026-12-06T15:45:00Z'));
    expect(at1045.map((c) => c.sessionId)).toEqual(['dx-s-203', 'dx-s-204']);
    for (const c of at1045) Object.assign(clock[c.sessionId], c.to);

    // Midnight: everything is over and has its recording.
    const late = planWatchClock(clock, Date.parse('2026-12-07T05:00:00Z'));
    for (const c of late) Object.assign(clock[c.sessionId], c.to);
    expect(Object.values(clock).every((e) => e.streamState === 'ended' && e.hasRecording)).toBe(true);
  });

  it('agrees with what a fresh seed would stamp at the same moment', () => {
    const clock = clockFrom(night);
    const at = new Date('2026-12-06T18:10:00Z');
    for (const c of planWatchClock(clock, at.getTime())) Object.assign(clock[c.sessionId], c.to);
    const fresh = buildDemoPlan({ now: at, photoOrigin: ORIGIN });
    expect(clockFrom(fresh)).toEqual(clock);
  });
});

describe('stale watch documents', () => {
  it('lists every watch document a run did not write, for the seed to delete', () => {
    expect(staleWatchPaths(['dx-s-202', 'dx-s-201', 'dx-s-108'], plan.writes)).toEqual([
      sessionZoomPath('dx-s-202'),
      watchPath('dx-s-201', WATCH_STREAM_DOC),
      watchPath('dx-s-201', WATCH_RECORDING_DOC),
      sessionZoomPath('dx-s-201'),
      watchPath('dx-s-108', WATCH_STREAM_DOC),
      watchPath('dx-s-108', WATCH_RECORDING_DOC),
      sessionZoomPath('dx-s-108'),
    ]);
  });
});
