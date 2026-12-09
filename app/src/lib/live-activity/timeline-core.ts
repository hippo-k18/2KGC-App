/**
 * The "Today at KGC" Live Activity's timeline (T528). Pure: no React, no
 * Firebase, no native module, so every decision here is unit tested.
 *
 * A Live Activity cannot run code. Its views are drawn by the system from the
 * last state the app sent, and only `Text(timerInterval:)` keeps moving on its
 * own. So the app sends two phases each time: the one in force now and the one
 * that follows, plus the instant the first stops being true (`staleAt`).
 * ActivityKit marks the activity stale at that instant and the widget switches
 * to the fallback phase. One step of lookahead is enough to keep the Lock
 * Screen honest through a session change while the phone is in a pocket; the
 * next foreground or background refresh sends the step after that.
 */

/** Anything with epoch milliseconds: a Firestore `Timestamp`, or a test stub. */
export interface Instant {
  toMillis(): number;
}

/** The fields of a session this needs. `Session` from `sessions.ts` satisfies it. */
export interface SessionLike {
  id: string;
  title: string;
  day?: string;
  timeZone?: string;
  roomName?: string;
  startsAt?: Instant | null;
  endsAt?: Instant | null;
  sponsorId?: string | null;
  deletedAt?: unknown;
}

/** One session on the day's plan. Instants in epoch milliseconds. */
export interface PlanItem {
  id: string;
  title: string;
  room: string;
  /** Sponsor name for the chip, or '' when the session is not sponsored. */
  sponsor: string;
  startsAt: number;
  endsAt: number;
}

/**
 * The day the activity shows. `schedule` is the person's own sessions from My
 * schedule; `live` is the whole programme, used only when they saved nothing.
 */
export interface DayPlan {
  day: string;
  source: 'schedule' | 'live';
  /** Sorted by start, then end, then title. Never empty. */
  items: PlanItem[];
}

/**
 * What the Lock Screen and Dynamic Island draw. This is the exact shape the
 * native module and the widget's `KGCPhase` struct carry, so it doubles as the
 * payload a push-to-update would send (phase 2). Instants are epoch SECONDS,
 * because that is what a JSON push payload can carry without a date strategy.
 */
export interface Phase {
  /** `now`: a session is running. `next`: the next one has not started. `done`: the day is over. */
  kind: 'now' | 'next' | 'done';
  sessionId: string;
  title: string;
  room: string;
  sponsor: string;
  startsAt: number;
  endsAt: number;
  /** "Up next", one line. Empty title and 0 start when there is nothing after. */
  nextTitle: string;
  nextRoom: string;
  nextStartsAt: number;
}

export interface ActivityContent {
  phase: Phase;
  /** Shown once `staleAt` passes and no newer state has arrived. */
  fallback: Phase | null;
  /** Epoch seconds when `phase` stops being true; 0 when it never does. */
  staleAt: number;
}

/** How long before the first session the activity may start. */
export const START_LEAD_MS = 60 * 60 * 1000;

/**
 * iOS ends a Live Activity 8 hours after it started (it may stay on the Lock
 * Screen for up to 4 more, frozen). A conference day is longer than that, so
 * an activity older than this is replaced with a fresh one the next time the
 * app is in the foreground, which is the only time one may be started.
 */
export const RESTART_AFTER_MS = 7 * 60 * 60 * 1000;

/** `YYYY-MM-DD` of an instant in a time zone. */
export function dayKey(ms: number, timeZone: string): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ms));
}

function millis(i: Instant | null | undefined): number | null {
  if (!i || typeof i.toMillis !== 'function') return null;
  const ms = i.toMillis();
  return Number.isFinite(ms) ? ms : null;
}

function byStart(a: PlanItem, b: PlanItem): number {
  return a.startsAt - b.startsAt || a.endsAt - b.endsAt || a.title.localeCompare(b.title);
}

/**
 * Today's sessions, as plan items. "Today" is read in each session's own time
 * zone, the same zone its `day` key was derived in, so a phone in London still
 * sees New York's Tuesday on New York's Tuesday.
 */
export function todaysItems(
  sessions: readonly SessionLike[],
  nowMs: number,
  defaultTimeZone: string,
  sponsorName: (s: SessionLike) => string = () => '',
): PlanItem[] {
  const out: PlanItem[] = [];
  for (const s of sessions) {
    if (s.deletedAt) continue;
    const start = millis(s.startsAt);
    const end = millis(s.endsAt);
    if (start === null || end === null || end <= start) continue;
    const zone = s.timeZone || defaultTimeZone;
    const today = dayKey(nowMs, zone);
    const day = s.day || dayKey(start, zone);
    if (day !== today) continue;
    out.push({
      id: s.id,
      title: s.title,
      room: s.roomName ?? '',
      sponsor: sponsorName(s),
      startsAt: start,
      endsAt: end,
    });
  }
  return out.sort(byStart);
}

export interface PlanInput {
  sessions: readonly SessionLike[];
  savedIds: ReadonlySet<string>;
  nowMs: number;
  timeZone: string;
  sponsorName?: (s: SessionLike) => string;
  /**
   * An activity following the whole programme is already on screen: keep it
   * through a break between sessions instead of ending it because nothing
   * happens to be live this minute.
   */
  continueLive?: boolean;
}

/**
 * The plan for today, or null when there is nothing to show.
 *
 * My schedule wins: if any of today's sessions are saved, the activity follows
 * exactly those. Otherwise it follows the whole programme, but only while
 * something is on now, so a person who saved nothing is not handed a Lock
 * Screen widget at breakfast. The `live` plan keeps every session of the day
 * so "Up next" still works once it is running.
 */
export function buildDayPlan(input: PlanInput): DayPlan | null {
  const all = todaysItems(input.sessions, input.nowMs, input.timeZone, input.sponsorName);
  if (all.length === 0) return null;
  const day = dayKey(all[0].startsAt, input.timeZone);
  const mine = all.filter((i) => input.savedIds.has(i.id));
  if (mine.length > 0) return { day, source: 'schedule', items: mine };
  const liveNow = all.some((i) => i.startsAt <= input.nowMs && input.nowMs < i.endsAt);
  return liveNow || input.continueLive ? { day, source: 'live', items: all } : null;
}

/** The last instant anything on the plan is running. */
export function planEnd(plan: DayPlan): number {
  return Math.max(...plan.items.map((i) => i.endsAt));
}

function planStart(plan: DayPlan): number {
  return Math.min(...plan.items.map((i) => i.startsAt));
}

const sec = (ms: number) => Math.round(ms / 1000);

function phaseOf(kind: Phase['kind'], focus: PlanItem | null, next: PlanItem | null): Phase {
  return {
    kind,
    sessionId: focus?.id ?? '',
    title: focus?.title ?? '',
    room: focus?.room ?? '',
    sponsor: focus?.sponsor ?? '',
    startsAt: focus ? sec(focus.startsAt) : 0,
    endsAt: focus ? sec(focus.endsAt) : 0,
    nextTitle: next?.title ?? '',
    nextRoom: next?.room ?? '',
    nextStartsAt: next ? sec(next.startsAt) : 0,
  };
}

/**
 * What is true at `t`, and until when.
 *
 * Running sessions: the one that started most recently is "now" (with
 * overlapping saved sessions, or a whole programme of parallel tracks, the
 * newest is the one somebody walking in is most likely in). "Up next" is the
 * first session to start after `t`. In a gap the next session takes the focus
 * with a countdown to its start. After the last session ends the day is done.
 */
export function phaseAt(plan: DayPlan, t: number): { phase: Phase; until: number } {
  const items = plan.items;
  const running = items.filter((i) => i.startsAt <= t && t < i.endsAt);
  const upcoming = items.filter((i) => i.startsAt > t);
  if (running.length > 0) {
    const current = running.reduce((a, b) =>
      b.startsAt > a.startsAt || (b.startsAt === a.startsAt && b.endsAt < a.endsAt) ? b : a,
    );
    const next = upcoming[0] ?? null;
    const until = Math.min(current.endsAt, next ? next.startsAt : Infinity);
    return { phase: phaseOf('now', current, next), until };
  }
  if (upcoming.length > 0) {
    const focus = upcoming[0];
    const after = upcoming.find((i) => i !== focus && i.startsAt >= focus.startsAt) ?? null;
    return { phase: phaseOf('next', focus, after), until: focus.startsAt };
  }
  return { phase: phaseOf('done', null, null), until: Infinity };
}

/** The state to send at `nowMs`: this phase, the one after it, and when to switch. */
export function activityContent(plan: DayPlan, nowMs: number): ActivityContent {
  const { phase, until } = phaseAt(plan, nowMs);
  if (!Number.isFinite(until)) return { phase, fallback: null, staleAt: 0 };
  return { phase, fallback: phaseAt(plan, until).phase, staleAt: sec(until) };
}

export type RunDecision =
  /** Nothing to do yet: too early in the day. */
  | 'wait'
  /** Show or update the activity. */
  | 'show'
  /** The day is over: end it. */
  | 'end';

/** Whether the activity should be on screen at `nowMs`. */
export function runDecision(plan: DayPlan | null, nowMs: number): RunDecision {
  if (!plan) return 'end';
  if (nowMs >= planEnd(plan)) return 'end';
  if (nowMs < planStart(plan) - START_LEAD_MS) return 'wait';
  return 'show';
}

/**
 * Whether a running activity should be replaced with a new one to reset iOS's
 * 8 hour clock. Only when it is old and there is still more than half an hour
 * of the day left to show; otherwise the old one sees the day out.
 */
export function needsRestart(startedAtMs: number | null, nowMs: number, plan: DayPlan): boolean {
  if (startedAtMs === null) return false;
  return nowMs - startedAtMs >= RESTART_AFTER_MS && planEnd(plan) - nowMs > 30 * 60 * 1000;
}

/** A stable key for "did the content change", so an unchanged state is not re-sent. */
export function contentKey(conference: string, c: ActivityContent): string {
  return JSON.stringify([conference, c.phase, c.fallback, c.staleAt]);
}
