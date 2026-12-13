import { COLLECTIONS, EVENT_ID, SUBCOLLECTIONS, type ChatBadge } from '@kgc/shared';

import { FIXTURE_SESSIONS } from '../../app/src/data/demo/agenda.js';
import { FIXTURE_ATTENDEES } from '../../app/src/data/demo/attendees.js';
import { rekey, rekeyAll, toNative, type DemoWrite } from './rekey.js';

/**
 * Session chat for the Demo Conference (T564): 8 to 20 lines on every talk
 * with a stream or a recording, from the sample attendees and the talk's own
 * speaker, timed against the session's start.
 *
 * A line is written only once its time has come, so a live talk's chat fills
 * up while it runs (`alive.ts` writes each line as it falls due) and nothing
 * sits in a chat dated after now. The ids are fixed (`dx-chat-…`), which keeps
 * every write idempotent and lets a re-anchor delete the lines the move has
 * put back in the future. A tester's own messages have random ids and are
 * never touched.
 */

export const DEMO_CHAT_ID_PREFIX = 'dx-chat-';

export interface ChatLine {
  id: string;
  authorId: string;
  badge?: ChatBadge;
  body: string;
  atMs: number;
}

export interface ChatSession {
  id: string;
  startsAtMs: number;
  endsAtMs: number;
}

const MINUTE = 60_000;

/** Said in the minutes before the start. */
const BEFORE = [
  'Got a seat near the front, it is filling up fast.',
  'Joining from the stream today. Audio is clear.',
  'Anyone else here from the morning workshop?',
  'Been waiting for this one all week.',
  'Good to see so many people here for this.',
];

/** Said while the talk runs, by attendees. */
const DURING = [
  'The slide on data lineage is exactly the problem we have.',
  'Is the deck going to be shared afterwards?',
  'We tried something close to this last year. The hard part was keeping the graph fresh.',
  'Great point about starting with a small ontology.',
  'How big was the team that built this?',
  'This is the clearest explanation of entity resolution I have heard.',
  'Would love to see the query that produced that chart.',
  'We are at the piloting stage, so this is very useful.',
  'Can someone share the link to the repo they mentioned?',
  'Same experience here: governance took longer than the build.',
  'That latency number is impressive for a graph that size.',
  'Taking notes for my team, this answers half our backlog.',
  'Does this work with property graphs as well as RDF?',
  'The before and after on the search results is convincing.',
  'Love that they showed the failures too.',
  'Anyone know if there is a hands-on session on this later?',
  'Our compliance team would ask the same question about access.',
  'That diagram is going straight into my next design review.',
  'Interesting that the LLM did better with less context once the graph was there.',
  'Good question from the room about cost.',
  'I would like to hear more about how they validate the extraction.',
  'Clapping from the stream.',
];

/** Said while the talk runs, by its speaker. */
const SPEAKER = [
  'Thanks for joining, everyone. Questions go in the Q&A tab and I will take them at the end.',
  'The slides will be on the session page after the talk.',
  'Good question on the chat. I will cover it in the last section.',
  'The repo link is in the session description.',
];

/** Said near the end. */
const AFTER = [
  'Thanks, that was one of the best talks today.',
  'Great session. Off to find the speaker at the coffee break.',
  'Really useful, thank you.',
];

/** A small stable hash, so a session always gets the same chat. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Who can speak in each session's chat: its speakers and the sample attendees. */
export interface ChatCast {
  attendees: readonly string[];
  speakersBySession: ReadonlyMap<string, readonly string[]>;
}

export function demoChatCast(): ChatCast {
  return {
    attendees: FIXTURE_ATTENDEES.map((a) => rekey(a.uid)),
    speakersBySession: new Map(FIXTURE_SESSIONS.map((s) => [rekey(s.id), rekeyAll(s.speakerIds)])),
  };
}

/**
 * The full chat of one session, every line with its time. Pure: the same
 * session at the same times always gives the same lines and ids.
 */
export function chatScript(session: ChatSession, cast: ChatCast): ChatLine[] {
  const h = hash(session.id);
  const count = 8 + (h % 13); // 8 to 20
  const duration = Math.max(session.endsAtMs - session.startsAtMs, 20 * MINUTE);
  const speaker = cast.speakersBySession.get(session.id)?.[0];
  const attendees = cast.attendees;
  const pickAttendee = (i: number) => attendees[(h + i * 7) % attendees.length];

  const lines: Omit<ChatLine, 'id'>[] = [];
  // Two before the start, one or two near the end, the rest spread over the talk.
  const before = 2;
  const after = count >= 12 ? 2 : 1;
  const during = count - before - after;
  for (let i = 0; i < before; i++) {
    lines.push({
      authorId: pickAttendee(i),
      body: BEFORE[(h + i) % BEFORE.length],
      atMs: session.startsAtMs - (8 - i * 4) * MINUTE,
    });
  }
  const speakerAt = speaker ? new Set([0, Math.floor(during / 2)]) : new Set<number>();
  let s = 0;
  for (let i = 0; i < during; i++) {
    const atMs = session.startsAtMs + Math.round(((i + 1) / (during + 1)) * duration * 0.85);
    if (speakerAt.has(i) && speaker) {
      lines.push({ authorId: speaker, badge: 'speaker', body: SPEAKER[(h + s++) % SPEAKER.length], atMs });
    } else {
      lines.push({ authorId: pickAttendee(before + i), body: DURING[(h + i * 3) % DURING.length], atMs });
    }
  }
  for (let i = 0; i < after; i++) {
    lines.push({
      authorId: pickAttendee(before + during + i),
      body: AFTER[(h + i) % AFTER.length],
      atMs: session.startsAtMs + duration - (2 - i) * MINUTE,
    });
  }
  return lines.map((l, i) => ({ ...l, id: `${DEMO_CHAT_ID_PREFIX}${session.id}-${String(i + 1).padStart(2, '0')}` }));
}

export const chatPath = (sessionId: string, lineId: string) =>
  `${COLLECTIONS.sessions}/${sessionId}/${SUBCOLLECTIONS.chat}/${lineId}`;

/** The document a line becomes, as `useSendChatMessage` writes one. */
export function chatWrite(sessionId: string, line: ChatLine): DemoWrite {
  return {
    path: chatPath(sessionId, line.id),
    data: toNative({
      eventId: EVENT_ID,
      sessionId,
      authorId: line.authorId,
      body: line.body,
      ...(line.badge ? { badge: line.badge } : {}),
      hidden: false,
      createdAt: new Date(line.atMs),
    }) as Record<string, unknown>,
  };
}

/**
 * The chat as of `nowMs`: the lines already due, and the paths of the lines
 * not due yet, which a re-anchor deletes in case an earlier clock wrote them.
 */
export function buildDemoChat(
  sessions: readonly ChatSession[],
  nowMs: number,
  cast: ChatCast = demoChatCast(),
): { writes: DemoWrite[]; notYet: string[] } {
  const writes: DemoWrite[] = [];
  const notYet: string[] = [];
  for (const s of sessions) {
    for (const line of chatScript(s, cast)) {
      if (line.atMs <= nowMs) writes.push(chatWrite(s.id, line));
      else notYet.push(chatPath(s.id, line.id));
    }
  }
  return { writes, notYet };
}

/** The lines that fell due in `(fromMs, toMs]`: what one alive tick writes. */
export function chatDue(
  sessions: readonly ChatSession[],
  fromMs: number,
  toMs: number,
  cast: ChatCast = demoChatCast(),
): DemoWrite[] {
  return sessions.flatMap((s) =>
    chatScript(s, cast)
      .filter((l) => l.atMs > fromMs && l.atMs <= toMs)
      .map((l) => chatWrite(s.id, l)),
  );
}
