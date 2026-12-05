/**
 * The three-finger gesture that opens feedback (T481, T509), as a pure state
 * machine so it can be tested without a phone.
 *
 * Two ways in, because people do both:
 *
 * - **Tap.** Three fingers come down and lift again within `TAP_MAX_MS` of
 *   the first touch. Build 5 had only the hold, and the owner's "three finger
 *   tap doesn't work at all" was a tap: it lifted before the hold time, so
 *   nothing happened, every time (T509).
 * - **Hold.** Three fingers stay down for `HOLD_MS`.
 *
 * Real fingers never land or lift at the same instant, so the third finger may
 * arrive up to `STAGGER_MS` after the first, and they may lift one by one.
 * Anything else spends it until every finger is up: a fourth finger, a finger
 * travelling more than `MOVE_SLOP` (a three-finger scroll or pinch), a finger
 * lifting before the third arrived, or a finger coming back down. One and two
 * finger gestures (scroll, pinch, swipe back) never arm it.
 */

export const FINGERS = 3;
export const HOLD_MS = 600;
/** First touch to last lift, for a tap. */
export const TAP_MAX_MS = 900;
/** First finger down to third finger down. */
export const STAGGER_MS = 400;
/** Points a finger may drift. Enough for a resting hand, far less than a scroll. */
export const MOVE_SLOP = 24;

export interface TouchPoint {
  id: number | string;
  x: number;
  y: number;
}

type Origins = Record<string, { x: number; y: number }>;

export type GestureState =
  | { phase: 'idle' }
  /** One or two fingers down, early enough to become three. */
  | { phase: 'gathering'; firstAt: number; origins: Origins; count: number }
  /** Three fingers reached. `lifting` once any of them has come up. */
  | { phase: 'armed'; firstAt: number; since: number; origins: Origins; count: number; lifting: boolean }
  /** Fired, or ruled out with fingers still down: wait for every finger to lift. */
  | { phase: 'spent' };

export const IDLE: GestureState = { phase: 'idle' };
const SPENT: GestureState = { phase: 'spent' };

export interface GestureStep {
  state: GestureState;
  /** True on the touch that completes a tap: open feedback now. */
  fire: boolean;
}

function moved(origins: Origins, touches: readonly TouchPoint[]): boolean {
  return touches.some((t) => {
    const o = origins[String(t.id)];
    return o ? Math.hypot(t.x - o.x, t.y - o.y) > MOVE_SLOP : false;
  });
}

function withNew(origins: Origins, touches: readonly TouchPoint[]): { origins: Origins; added: boolean } {
  let added = false;
  const next = { ...origins };
  for (const t of touches) {
    const k = String(t.id);
    if (!next[k]) {
      next[k] = { x: t.x, y: t.y };
      added = true;
    }
  }
  return { origins: next, added };
}

/**
 * The next state after a touch event, given every finger currently down
 * (`touches` is the platform's full list, not just the one that changed).
 */
export function stepGesture(state: GestureState, touches: readonly TouchPoint[], now: number): GestureStep {
  if (touches.length === 0) {
    const fire = state.phase === 'armed' && now - state.firstAt <= TAP_MAX_MS;
    return { state: IDLE, fire };
  }
  if (state.phase === 'spent') return { state, fire: false };
  if (touches.length > FINGERS) return { state: SPENT, fire: false };

  if (state.phase === 'idle') {
    const { origins } = withNew({}, touches);
    return step({ phase: 'gathering', firstAt: now, origins, count: touches.length }, touches, now);
  }

  if (moved(state.origins, touches)) return { state: SPENT, fire: false };
  const { origins, added } = withNew(state.origins, touches);

  if (state.phase === 'gathering') {
    if (touches.length < state.count) return { state: SPENT, fire: false };
    return step({ ...state, origins, count: touches.length }, touches, now);
  }

  // Armed: the same three fingers, now possibly lifting one by one.
  if (added || touches.length > state.count) return { state: SPENT, fire: false };
  return {
    state: { ...state, count: touches.length, lifting: state.lifting || touches.length < FINGERS },
    fire: false,
  };
}

/** Gathering with three down arms it, if the third came soon enough. */
function step(state: Extract<GestureState, { phase: 'gathering' }>, _t: readonly TouchPoint[], now: number): GestureStep {
  if (state.count < FINGERS) return { state, fire: false };
  if (now - state.firstAt > STAGGER_MS) return { state: SPENT, fire: false };
  return {
    state: { phase: 'armed', firstAt: state.firstAt, since: now, origins: state.origins, count: FINGERS, lifting: false },
    fire: false,
  };
}

/** True when three still fingers have been held long enough. */
export function holdComplete(state: GestureState, now: number): boolean {
  return state.phase === 'armed' && !state.lifting && now - state.since >= HOLD_MS;
}

/** What a touch-cancel (the OS or a scroll view taking the touches) does: drop it. */
export function cancelGesture(state: GestureState): GestureState {
  return state.phase === 'idle' ? IDLE : SPENT;
}
