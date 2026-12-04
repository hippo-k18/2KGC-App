/**
 * The three-finger long press that opens feedback (T481), as a pure state
 * machine so it can be tested without a phone.
 *
 * It arms when exactly three fingers are down, and fires when all three have
 * stayed within `MOVE_SLOP` of where they landed for `HOLD_MS`. Anything else
 * disarms it: a fourth finger, a finger lifting, or any finger travelling, so a
 * three-finger scroll or pinch never opens it. One- and two-finger gestures
 * (scroll, pinch, swipe back) never arm it at all. After it fires it stays
 * quiet until every finger is up, so one hold opens it once.
 */

export const FINGERS = 3;
export const HOLD_MS = 600;
/** Points a finger may drift while held. Enough for a resting hand, far less than a scroll. */
export const MOVE_SLOP = 24;

export interface TouchPoint {
  id: number | string;
  x: number;
  y: number;
}

export type GestureState =
  | { phase: 'idle' }
  | { phase: 'armed'; since: number; origins: Record<string, { x: number; y: number }> }
  /** Fired, or disarmed with fingers still down: wait for every finger to lift. */
  | { phase: 'spent' };

export const IDLE: GestureState = { phase: 'idle' };

/**
 * The next state after a touch event, given every finger currently down
 * (`touches` is the platform's full list, not just the one that changed).
 */
export function nextGestureState(state: GestureState, touches: readonly TouchPoint[], now: number): GestureState {
  if (touches.length === 0) return IDLE;

  if (state.phase === 'spent') return state;

  if (state.phase === 'idle') {
    if (touches.length !== FINGERS) return IDLE;
    const origins: Record<string, { x: number; y: number }> = {};
    for (const t of touches) origins[String(t.id)] = { x: t.x, y: t.y };
    return { phase: 'armed', since: now, origins };
  }

  // Armed: the same three fingers, none of them travelling.
  if (touches.length !== FINGERS) return { phase: 'spent' };
  for (const t of touches) {
    const o = state.origins[String(t.id)];
    if (!o) return { phase: 'spent' };
    if (Math.hypot(t.x - o.x, t.y - o.y) > MOVE_SLOP) return { phase: 'spent' };
  }
  return state;
}

/** True when an armed hold has lasted long enough. */
export function holdComplete(state: GestureState, now: number): boolean {
  return state.phase === 'armed' && now - state.since >= HOLD_MS;
}

/** What a touch-cancel (the OS or a scroll view taking the touches) does: drop the hold. */
export function cancelGesture(state: GestureState): GestureState {
  return state.phase === 'idle' ? IDLE : { phase: 'spent' };
}
