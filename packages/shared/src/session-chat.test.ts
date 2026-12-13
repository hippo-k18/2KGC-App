import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  CHAT_MAX_LENGTH,
  CHAT_MIN_GAP_MS,
  CHAT_WINDOW_MAX,
  CHAT_WINDOW_MS,
  chatBodyProblem,
  chatEnabledFor,
  isChatMuted,
  nextChatLimit,
} from './session-chat';

describe('nextChatLimit', () => {
  it('opens a window on the first message', () => {
    expect(nextChatLimit(null, 1000)).toEqual({ ok: true, newWindow: true, count: 1 });
  });
  it('waits out the gap', () => {
    const r = nextChatLimit({ lastAtMs: 1000, windowStartMs: 1000, count: 1 }, 1000 + CHAT_MIN_GAP_MS);
    expect(r.ok).toBe(false);
  });
  it('counts up inside the window, and stops at the cap', () => {
    expect(nextChatLimit({ lastAtMs: 0, windowStartMs: 0, count: 3 }, 10_000)).toEqual({
      ok: true,
      newWindow: false,
      count: 4,
    });
    const capped = nextChatLimit({ lastAtMs: 0, windowStartMs: 0, count: CHAT_WINDOW_MAX }, 10_000);
    expect(capped).toEqual({ ok: false, waitMs: CHAT_WINDOW_MS - 10_000 });
  });
  it('starts a new window once the minute is up', () => {
    expect(
      nextChatLimit({ lastAtMs: 0, windowStartMs: 0, count: CHAT_WINDOW_MAX }, CHAT_WINDOW_MS),
    ).toEqual({ ok: true, newWindow: true, count: 1 });
  });
});

describe('chat helpers', () => {
  it('checks the body', () => {
    expect(chatBodyProblem('  ')).not.toBeNull();
    expect(chatBodyProblem('x'.repeat(CHAT_MAX_LENGTH))).toBeNull();
    expect(chatBodyProblem('x'.repeat(CHAT_MAX_LENGTH + 1))).not.toBeNull();
  });
  it('reads chat as on unless switched off', () => {
    expect(chatEnabledFor({})).toBe(true);
    expect(chatEnabledFor({ chatEnabled: true })).toBe(true);
    expect(chatEnabledFor({ chatEnabled: false })).toBe(false);
  });
  it('reads a mute per session and event-wide', () => {
    expect(isChatMuted(null, 's1')).toBe(false);
    expect(isChatMuted({ all: false, sessions: ['s1'] }, 's1')).toBe(true);
    expect(isChatMuted({ all: false, sessions: ['s1'] }, 's2')).toBe(false);
    expect(isChatMuted({ all: true, sessions: [] }, 's2')).toBe(true);
  });
});

describe('firestore.rules holds the same limits', () => {
  const rules = readFileSync(join(__dirname, '../../../firestore.rules'), 'utf8');
  const limits = rules.slice(rules.indexOf('match /sessionChatLimits/{uid}'));
  const chat = rules.slice(rules.indexOf('match /chat/{messageId}'));
  it('gap, window and count', () => {
    expect(limits).toContain(`duration.value(${CHAT_MIN_GAP_MS / 1000}, 's')`);
    expect(limits).toContain(`duration.value(${CHAT_WINDOW_MS / 1000}, 's')`);
    expect(limits).toContain(`request.resource.data.count <= ${CHAT_WINDOW_MAX}`);
  });
  it('length', () => {
    expect(chat).toContain(`cleanText(d.body, ${CHAT_MAX_LENGTH})`);
  });
});
