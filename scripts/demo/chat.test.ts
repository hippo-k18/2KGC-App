import { COLLECTIONS, SUBCOLLECTIONS } from '@kgc/shared';
import { describe, expect, it } from 'vitest';

import { DEMO_CHAT_ID_PREFIX, buildDemoChat, chatDue, chatScript, demoChatCast } from './chat';
import { buildDemoPlan } from './plan';
import { sessionClockWrites } from './seed';

const MIN = 60_000;
const cast = demoChatCast();
const START = Date.parse('2026-12-06T15:00:00Z');
const session = { id: 'dx-s-202', startsAtMs: START, endsAtMs: START + 60 * MIN };

describe('the demo session chat script', () => {
  it('gives every demo talk 8 to 20 lines, with fixed unique ids', () => {
    for (const id of [...cast.speakersBySession.keys()]) {
      const lines = chatScript({ id, startsAtMs: START, endsAtMs: START + 45 * MIN }, cast);
      expect(lines.length).toBeGreaterThanOrEqual(8);
      expect(lines.length).toBeLessThanOrEqual(20);
      expect(new Set(lines.map((l) => l.id)).size).toBe(lines.length);
      for (const l of lines) expect(l.id.startsWith(`${DEMO_CHAT_ID_PREFIX}${id}-`)).toBe(true);
    }
  });

  it('is the same every time for the same session', () => {
    expect(chatScript(session, cast)).toEqual(chatScript(session, cast));
  });

  it('times lines against the session: a little before the start, the rest during it', () => {
    const lines = chatScript(session, cast);
    for (const l of lines) {
      expect(l.atMs).toBeGreaterThanOrEqual(START - 10 * MIN);
      expect(l.atMs).toBeLessThanOrEqual(session.endsAtMs);
    }
    expect(lines.filter((l) => l.atMs > START).length).toBeGreaterThan(lines.length / 2);
    // In order, so the chat reads as a conversation.
    expect(lines.map((l) => l.atMs)).toEqual([...lines.map((l) => l.atMs)].sort((a, b) => a - b));
  });

  it('moves every line with the session when the schedule shifts', () => {
    const shift = 7 * 60 * MIN;
    const moved = chatScript({ ...session, startsAtMs: START + shift, endsAtMs: session.endsAtMs + shift }, cast);
    const before = chatScript(session, cast);
    expect(moved.map((l) => l.id)).toEqual(before.map((l) => l.id));
    expect(moved.map((l) => l.atMs - shift)).toEqual(before.map((l) => l.atMs));
  });

  it('comes from sample attendees, and from the talk speaker with the Speaker badge', () => {
    const attendees = new Set(cast.attendees);
    const speakers = new Set(cast.speakersBySession.get('dx-s-202'));
    const lines = chatScript(session, cast);
    for (const l of lines) {
      if (l.badge === 'speaker') expect(speakers.has(l.authorId)).toBe(true);
      else expect(attendees.has(l.authorId)).toBe(true);
    }
    expect(lines.some((l) => l.badge === 'speaker')).toBe(true);
  });

  it('reads as people talking: no em dashes, no weekday names', () => {
    const bodies = [...cast.speakersBySession.keys()].flatMap((id) =>
      chatScript({ id, startsAtMs: START, endsAtMs: START + 60 * MIN }, cast).map((l) => l.body),
    );
    for (const b of bodies) {
      expect(b).not.toMatch(/—/);
      expect(b).not.toMatch(/\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/);
    }
  });
});

describe('the chat as of now', () => {
  it('writes only the lines already due and lists the rest for deletion', () => {
    const now = START + 20 * MIN;
    const { writes, notYet } = buildDemoChat([session], now, cast);
    const all = chatScript(session, cast);
    expect(writes.length + notYet.length).toBe(all.length);
    expect(writes.length).toBeGreaterThan(0);
    expect(notYet.length).toBeGreaterThan(0);
    for (const w of writes) {
      expect(w.path.startsWith(`${COLLECTIONS.sessions}/dx-s-202/${SUBCOLLECTIONS.chat}/`)).toBe(true);
      const d = w.data as Record<string, unknown>;
      expect(d.hidden).toBe(false);
      expect(d.sessionId).toBe('dx-s-202');
      expect((d.createdAt as Date).getTime()).toBeLessThanOrEqual(now);
    }
  });

  it('hands each line to exactly one alive tick', () => {
    const ticks = Array.from({ length: 120 }, (_, i) => START - 15 * MIN + i * MIN);
    const seen: string[] = [];
    for (let i = 1; i < ticks.length; i++) seen.push(...chatDue([session], ticks[i - 1], ticks[i], cast).map((w) => w.path));
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length).toBe(chatScript(session, cast).length);
  });
});

describe('the chat in the demo plan', () => {
  const NOW = new Date('2026-12-06T20:20:00Z'); // Sunday 15:20 in New York
  const plan = buildDemoPlan({ now: NOW, photoOrigin: 'https://www.knowledgegraph.tech', anchorNow: true });
  const chatWrites = plan.writes.filter((w) => w.path.split('/')[2] === SUBCOLLECTIONS.chat);

  it('seeds chat on the live talk and on earlier recordings, and nothing dated after now', () => {
    const sessionsWithChat = new Set(chatWrites.map((w) => w.path.split('/')[1]));
    for (const id of plan.watch.live) expect(sessionsWithChat.has(id)).toBe(true);
    expect(plan.watch.recordings.some((id) => sessionsWithChat.has(id))).toBe(true);
    for (const w of chatWrites) {
      expect(((w.data as Record<string, unknown>).createdAt as Date).getTime()).toBeLessThanOrEqual(NOW.getTime());
    }
    for (const id of plan.watch.live) {
      const n = chatWrites.filter((w) => w.path.split('/')[1] === id).length;
      expect(n).toBeGreaterThanOrEqual(3);
    }
  });

  it('moves the sample chat on a re-anchor, and never a tester message', () => {
    const clock = sessionClockWrites(plan.writes).map((w) => w.path);
    for (const w of chatWrites) expect(clock).toContain(w.path);
    expect(sessionClockWrites([{ path: `${COLLECTIONS.sessions}/dx-s-202/${SUBCOLLECTIONS.chat}/abc123`, data: {} }])).toEqual([]);
  });
});
