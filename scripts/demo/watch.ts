import {
  COLLECTIONS,
  EVENT_ID,
  SUBCOLLECTIONS,
  WATCH_RECORDING_DOC,
  WATCH_STREAM_DOC,
  parseStreamSource,
  parseZoomJoin,
  type StreamProvider,
  type StreamState,
} from '@kgc/shared';

import type { DemoWrite } from './rekey.js';

/**
 * Watch links for the Demo Conference (T539 item 11), so Watch has something
 * to play.
 *
 * Written in exactly the dashboard's shape: the two documents
 * `sessions/{id}/watch/{stream|recording}` that `saveStreamAction` and
 * `saveRecordingAction` write (apps/organizer/.../session-manager/watch-actions.ts),
 * and the public flags its `stampSession()` puts on the session document
 * (`streamState`, `hasRecording`). The links go through the same
 * `parseStreamSource()` the dashboard uses, so what is stored is its
 * normalised output, with the pasted string kept as `source`.
 *
 * Who gets what. Every talk today (not the social slots: breakfast, lunch,
 * the meetup) gets BOTH documents, whatever the time, so a nightly
 * `--no-anchor` reset still leaves the whole day watchable. What moves with
 * the clock is only the state, decided by one pure function, `watchFlagsAt()`:
 *   · before the talk: `streamState: 'scheduled'` ("Streaming later");
 *   · while it is on:  `streamState: 'live'`;
 *   · after it:        `streamState: 'ended'` and `hasRecording: true`.
 * The seed stamps that state at seed time, and `alive.ts` moves it along once
 * a minute (`planWatchClock()`), writing only what changed.
 *
 * The state is in two places and both move together: the session's
 * `streamState` (what the agenda and the Watch list read) and the stream
 * document's own `state` (what the player panel branches on).
 *
 * One deliberate difference from `stampSession()`: the dashboard sets
 * `hasRecording` as soon as a recording document exists. Here it is set only
 * once the talk has ended, so a talk that has not happened yet does not list
 * a recording of itself. The document is there all along; the flag is what
 * the app reads first.
 *
 * The Zoom stream follows T540's server-only passcode model: the client
 * stream document holds only the clean link, and the join (meeting number,
 * kind, passcode, full link) goes to `sessionZoom/{id}`, which no client can
 * read. The session also carries `streamProvider`, as `stampSession()` now
 * writes it, so Watch can offer "Join in app" without the gated document.
 *
 * `allowedTicketTypes` is `[]` (every ticket, which is what the demo pass
 * holds) and the recording has no `availableFrom` / `availableUntil`, so
 * `firestore.rules`' window check passes and nothing is closed. The session
 * therefore carries no `watchRestricted`, `streamTicketTypes`,
 * `recordingTicketTypes` or `recordingUntil`, exactly as `stampSession()`
 * leaves them for an unrestricted, open-ended setup.
 *
 * ── The links ───────────────────────────────────────────────────────────────
 *
 * Public, official sample videos only, chosen because the providers
 * themselves use them in their documentation and keep them up:
 *
 *   · YouTube `M7lc1UVf-VE`: the Google Developers video the YouTube IFrame
 *     Player API reference embeds in its own examples.
 *   · Vimeo `76979871`: the Vimeo staff video used in the Vimeo Player API
 *     (player.js) examples.
 *   · Zoom `https://zoom.us/test`: Zoom's own "join a test meeting" page. Any
 *     https link on zoom.us parses as Zoom (no meeting id needed), Zoom cannot
 *     be framed, so the app shows the "Join in Zoom" handoff button instead of
 *     a player. A made-up `zoom.us/j/<id>` could be somebody's real meeting;
 *     the test page cannot.
 */

export const DEMO_WATCH_LINKS: Readonly<Record<StreamProvider, string>> = {
  youtube: 'https://www.youtube.com/watch?v=M7lc1UVf-VE',
  vimeo: 'https://vimeo.com/76979871',
  // No public StreamYard broadcast to point a demo at, so none is seeded.
  streamyard: '',
  zoom: 'https://zoom.us/test',
  embed: '',
};

/**
 * Per-session links that replace the provider default. The 10:00 legal-graphs
 * talk streams KGC's own YouTube channel video (T540).
 */
export const STREAM_LINK_BY_SESSION: Readonly<Record<string, string>> = {
  'dx-s-203': 'https://www.youtube.com/watch?v=W2R83qKWSfo',
};

/**
 * Who streams on which provider. The 10:00 block is the one an anchored reset
 * puts on now: the legal-graphs talk and the two-hour workshop play in the app
 * (YouTube), and the drug-discovery talk is the Zoom session ("Join in app",
 * which falls back to opening Zoom's test page, T540). Any other session
 * alternates YouTube and Vimeo.
 */
export const STREAM_PROVIDER_BY_SESSION: Readonly<Record<string, StreamProvider>> = {
  'dx-s-203': 'youtube',
  'dx-s-204': 'zoom',
  'dx-s-205': 'youtube',
};

/**
 * Recordings are never Zoom: the test page is not a recording. The finished
 * keynote has the Vimeo recording (T540).
 */
export const RECORDING_PROVIDER_BY_SESSION: Readonly<Record<string, StreamProvider>> = {
  'dx-s-202': 'vimeo',
  'dx-s-203': 'vimeo',
  'dx-s-204': 'vimeo',
  'dx-s-205': 'youtube',
};

export interface WatchCandidateSession {
  id: string;
  title: string;
  format: string;
  startsAt: Date;
  endsAt: Date;
  /** Only today's sessions are streamed. */
  today: boolean;
  /**
   * On a day before today (T550): the talk is over, so it gets its recording
   * only, already up, and no stream. Watch's "Recordings" then has the earlier
   * days' talks whatever the time, not just what ended today.
   */
  past?: boolean;
}

/** The public watch flags a session carries at one moment. */
export interface WatchFlags {
  streamState: StreamState;
  hasRecording: boolean;
}

/**
 * The one clock rule, shared by the seed and `alive.ts`: scheduled before the
 * start, live from the start until the end, ended (with its recording up)
 * from the end on.
 */
export function watchFlagsAt(startsAtMs: number, endsAtMs: number, nowMs: number): WatchFlags {
  if (nowMs < startsAtMs) return { streamState: 'scheduled', hasRecording: false };
  if (nowMs < endsAtMs) return { streamState: 'live', hasRecording: false };
  return { streamState: 'ended', hasRecording: true };
}

/** Today's talks, in start order. Social slots get no links. */
export function watchableSessions<T extends WatchCandidateSession>(sessions: readonly T[]): T[] {
  return sessions
    .filter((s) => s.today && s.format !== 'social')
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id));
}

/** Earlier days' talks that have finished, in start order (T550). */
export function pastRecordedSessions<T extends WatchCandidateSession>(sessions: readonly T[]): T[] {
  return sessions
    .filter((s) => s.past && !s.today && s.format !== 'social')
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id));
}

/**
 * The session-document fields for some flags, as `stampSession()` writes them:
 * `hasRecording` is `true` or absent, never `false`.
 */
export function sessionWatchFields(f: WatchFlags): { streamState: StreamState; hasRecording?: true } {
  return f.hasRecording ? { streamState: f.streamState, hasRecording: true } : { streamState: f.streamState };
}

/** The session-document watch fields: the clock's flags plus `streamProvider` (T540). */
export type SessionWatchFields = { streamState: StreamState; hasRecording?: true; streamProvider: StreamProvider };

/** A past day's talk: its recording is up and it never streamed. */
export type PastRecordingFields = { hasRecording: true };

export interface DemoWatchPlan {
  /** Session id → the flags to put on the session document. */
  sessionFlags: Map<string, SessionWatchFields | PastRecordingFields>;
  /** The watch documents, ready for the seed's batch writer. */
  writes: DemoWrite[];
  /** Every session given a stream today, in start order. */
  sessions: string[];
  /** Earlier days' talks given a recording only (T550), in start order. */
  recordings: string[];
  /** Of those, by state at `now`. */
  live: string[];
  scheduled: string[];
  ended: string[];
}

export const watchPath = (sessionId: string, doc: string) =>
  `${COLLECTIONS.sessions}/${sessionId}/${SUBCOLLECTIONS.watch}/${doc}`;

/** The server-only Zoom join of a session (T540). */
export const sessionZoomPath = (sessionId: string) => `${COLLECTIONS.sessionZoom}/${sessionId}`;

function parsed(provider: StreamProvider, override?: string) {
  const source = override ?? DEMO_WATCH_LINKS[provider];
  const r = parseStreamSource(provider, source);
  if (!r.ok) throw new Error(`Demo ${provider} link does not parse: ${r.error}`);
  return { source, ...r.value };
}

/** The common fields, as `saveStreamAction` / `saveRecordingAction` write them. */
function linkFields(sessionId: string, provider: StreamProvider, now: Date, override?: string) {
  const p = parsed(provider, override);
  return {
    eventId: EVENT_ID,
    sessionId,
    provider: p.provider,
    source: p.source,
    watchUrl: p.watchUrl,
    embedUrl: p.embedUrl,
    // The dashboard deletes `videoId` when there is none (Zoom); absent here.
    ...(p.videoId ? { videoId: p.videoId } : {}),
    embeddable: p.embeddable,
    allowedTicketTypes: [] as string[],
    updatedAt: now,
  };
}

export function buildDemoWatch(sessions: readonly WatchCandidateSession[], now: Date): DemoWatchPlan {
  const plan: DemoWatchPlan = { sessionFlags: new Map(), writes: [], sessions: [], recordings: [], live: [], scheduled: [], ended: [] };
  const t = now.getTime();

  watchableSessions(sessions).forEach((s, i) => {
    const fallback: StreamProvider = i % 2 === 0 ? 'youtube' : 'vimeo';
    const flags = watchFlagsAt(s.startsAt.getTime(), s.endsAt.getTime(), t);
    const streamProvider = STREAM_PROVIDER_BY_SESSION[s.id] ?? fallback;
    let recordingProvider = RECORDING_PROVIDER_BY_SESSION[s.id] ?? fallback;
    if (recordingProvider === 'zoom') recordingProvider = 'vimeo';

    const streamLink = STREAM_LINK_BY_SESSION[s.id];
    plan.writes.push({
      path: watchPath(s.id, WATCH_STREAM_DOC),
      data: { ...linkFields(s.id, streamProvider, now, streamLink), state: flags.streamState },
    });
    if (streamProvider === 'zoom') {
      const join = parseZoomJoin({ link: streamLink ?? DEMO_WATCH_LINKS.zoom });
      if (!join.ok) throw new Error(`Demo Zoom for ${s.id}: ${join.error}`);
      plan.writes.push({
        path: sessionZoomPath(s.id),
        data: {
          eventId: EVENT_ID,
          sessionId: s.id,
          meetingNumber: join.value.meetingNumber,
          kind: join.value.kind,
          passcode: join.value.passcode,
          joinUrl: join.value.joinUrl,
          updatedAt: now,
        },
      });
    }
    plan.writes.push({
      path: watchPath(s.id, WATCH_RECORDING_DOC),
      // Title defaults to the session's, as the dashboard does when left
      // blank. No duration, no window: both are optional and absent.
      data: { ...linkFields(s.id, recordingProvider, now), title: s.title },
    });
    plan.sessionFlags.set(s.id, { ...sessionWatchFields(flags), streamProvider });
    plan.sessions.push(s.id);
    plan[flags.streamState === 'live' ? 'live' : flags.streamState === 'scheduled' ? 'scheduled' : 'ended'].push(s.id);
  });

  pastRecordedSessions(sessions).forEach((s, i) => {
    const provider: StreamProvider = i % 2 === 0 ? 'vimeo' : 'youtube';
    plan.writes.push({
      path: watchPath(s.id, WATCH_RECORDING_DOC),
      data: { ...linkFields(s.id, provider, now), title: s.title },
    });
    plan.sessionFlags.set(s.id, { hasRecording: true });
    plan.recordings.push(s.id);
  });

  return plan;
}

/**
 * What `alive.ts` remembers about each of today's streamed sessions, in its
 * server-only state: the times, and the flags last written.
 */
export interface WatchClockEntry {
  startsAtMs: number;
  endsAtMs: number;
  streamState: StreamState;
  hasRecording: boolean;
}

export interface WatchClockChange {
  sessionId: string;
  from: WatchFlags;
  to: WatchFlags;
}

/**
 * The flag changes due at `nowMs`. Only sessions whose flags differ from what
 * was last written; an idle minute returns nothing and writes nothing.
 */
export function planWatchClock(entries: Readonly<Record<string, WatchClockEntry>>, nowMs: number): WatchClockChange[] {
  const out: WatchClockChange[] = [];
  for (const id of Object.keys(entries).sort()) {
    const e = entries[id];
    const to = watchFlagsAt(e.startsAtMs, e.endsAtMs, nowMs);
    if (to.streamState !== e.streamState || to.hasRecording !== e.hasRecording) {
      out.push({ sessionId: id, from: { streamState: e.streamState, hasRecording: e.hasRecording }, to });
    }
  }
  return out;
}

/**
 * The watch documents of the given sessions that this plan does NOT write,
 * and their server-only Zoom joins (T540). The seed deletes them, so a soft
 * reset at another time of day leaves no orphan link behind a session whose
 * flags it just cleared.
 */
export function staleWatchPaths(sessionIds: readonly string[], writes: readonly DemoWrite[]): string[] {
  const written = new Set(writes.map((w) => w.path));
  return sessionIds
    .flatMap((id) => [watchPath(id, WATCH_STREAM_DOC), watchPath(id, WATCH_RECORDING_DOC), sessionZoomPath(id)])
    .filter((p) => !written.has(p));
}
