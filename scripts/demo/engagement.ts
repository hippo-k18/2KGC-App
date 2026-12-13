/**
 * Gamification on the Demo Conference (T555): the sample people need scores
 * that look like a busy event, and a tester must still be able to climb past
 * them.
 *
 * ── The design ──────────────────────────────────────────────────────────────
 *
 * There is one scoring path, the real one: `recomputeEngagement()` from
 * `scripts/src/lib/engagement.ts`. The seed's posts, replies, reactions,
 * questions, ballots and DMs already earn the sample people points through it.
 * What the seed cannot hold is the rest of a conference day (walking in at the
 * door, visiting booths, saving contacts, chatting in sessions), so this module
 * makes those up, deterministically per person, and the recompute takes them
 * as `extraEvents`. They go through the same values, caps and reset as
 * anything a tester does, so:
 *   - an organizer who changes a value in the demo dashboard sees the sample
 *     people follow, and "Reset scores" empties the board like on live;
 *   - a tester earns points the normal way and overtakes sample people;
 *   - nothing is stored that a later run has to respect or clean up.
 *
 * Each person's activity is spread over the rolled days up to today, at fixed
 * local times, and only what is before `now` counts. So the board fills in
 * through the day and changes a little each time the alive runner recomputes.
 *
 * The seed calls the recompute once so the board is full straight after a
 * reset; `alive.ts` re-runs it (see `shouldRecompute`).
 */
import type { EngagementAction, EngagementEvent, GamificationSettings } from '@kgc/shared';
import { TIME_ZONE } from '@kgc/shared';
import { fromZonedTime } from 'date-fns-tz';

import { hash } from './alive-core.js';
import { TODAY_INDEX } from './dates.js';

/** `settings/gamification.values` on the demo. */
export const DEMO_GAMIFICATION: GamificationSettings = {
  enabled: true,
  points: {},
  caps: {},
  prizes: 'Top three on Friday at 3 pm win a KGC hoodie. Collect them at the registration desk.',
  excludeStaff: true,
  excludeSpeakers: false,
  resetAtMs: 0,
  // No lower bound: the sample activity is dated before the seed runs, and
  // every client write on the demo is stamped by the rules (T564).
  startsAtMs: 0,
};

/** At most one recompute per this, and only when a tester did something. */
export const ENGAGEMENT_MIN_INTERVAL_MS = 10 * 60_000;
/** At least one recompute per this, to pick up what the alive lookbacks do not see (chat, reactions, contacts). */
export const ENGAGEMENT_IDLE_INTERVAL_MS = 60 * 60_000;

/**
 * Whether this alive run should recompute. The demo is on Spark (50k reads a
 * day) and a recompute reads every source document, about 450 on a fresh
 * seed. Every ten minutes would be 65k a day on its own; hourly plus "ten
 * minutes after a tester posted, asked, voted or messaged" stays near 10k to
 * 20k.
 */
export function shouldRecompute(lastAtMs: number | undefined, lastTesterActivityMs: number | undefined, nowMs: number): boolean {
  if (!lastAtMs) return true;
  const since = nowMs - lastAtMs;
  if (since >= ENGAGEMENT_IDLE_INTERVAL_MS) return true;
  return since >= ENGAGEMENT_MIN_INTERVAL_MS && (lastTesterActivityMs ?? 0) > lastAtMs;
}

/** What one person did on one day, by intensity 0..1. */
const PER_DAY: { action: EngagementAction; max: number; min: number }[] = [
  { action: 'checkIn', max: 4, min: 1 },
  { action: 'boothStamp', max: 5, min: 0 },
  { action: 'connection', max: 3, min: 0 },
  { action: 'chatMessage', max: 4, min: 0 },
];

/** From 08:30 to 18:00 local, in minutes. */
const DAY_START = '08:30';
const DAY_MINUTES = 570;

/**
 * The made-up activity of the sample people, on the rolled days up to today
 * and not after `now`. Deterministic: the same people, days and `now` always
 * give the same events.
 *
 * Intensity is skewed (a square), so a few people are very active and most
 * are moderately so, which gives the board a long tail rather than a block.
 * A few people skip a day.
 */
export function demoEngagementEvents(
  uids: readonly string[],
  days: readonly string[],
  now: Date,
  timeZone = TIME_ZONE,
): EngagementEvent[] {
  const nowMs = now.getTime();
  const out: EngagementEvent[] = [];
  for (const uid of uids) {
    const f = (hash(`engagement:${uid}`) % 1000) / 1000;
    const intensity = f * f;
    for (let d = 0; d <= TODAY_INDEX && d < days.length; d++) {
      const dayHash = hash(`engagement:${uid}:${days[d]}`);
      // About one in six people missed each earlier day.
      if (d < TODAY_INDEX && dayHash % 6 === 0) continue;
      const startMs = fromZonedTime(`${days[d]}T${DAY_START}`, timeZone).getTime();
      for (const { action, max, min } of PER_DAY) {
        const jitter = ((dayHash >>> 3) % 3) - 1;
        const n = Math.max(min, Math.round(intensity * max) + jitter);
        for (let i = 0; i < n; i++) {
          const minute = hash(`${uid}|${action}|${days[d]}|${i}`) % DAY_MINUTES;
          const atMs = startMs + minute * 60_000;
          if (atMs <= nowMs) out.push({ uid, action, atMs });
        }
      }
    }
  }
  return out;
}
