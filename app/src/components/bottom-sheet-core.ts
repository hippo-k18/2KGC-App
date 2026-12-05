/**
 * The arithmetic of a bottom sheet, kept apart from React so it can be tested.
 *
 * The bug this exists to stop (T498, owner): a transparent `Modal` with
 * `animationType="slide"` slides its WHOLE window up, so the grey dim rose from
 * the bottom of the screen with the sheet. A dim belongs to the screen behind
 * it: it fades where it is, and only the sheet moves.
 */

/** Distance the sheet travels when it is not yet measured, in points. */
export const UNMEASURED_TRAVEL = 480;

/** Dragged further than this share of its height, the sheet closes. */
export const DISMISS_SHARE = 0.3;

/** A downward flick faster than this (pt/s) closes it whatever the distance. */
export const DISMISS_VELOCITY = 900;

export type SheetFrame = {
  /** Opacity of the dim. It never moves. */
  backdrop: number;
  /** How far down the sheet sits, in points. 0 is fully open. */
  translateY: number;
  /** Opacity of the sheet itself: 1, except under Reduce Motion. */
  opacity: number;
};

/**
 * Where everything is at open-progress `p` (0 closed, 1 open), plus any
 * downward drag in points. Under Reduce Motion the sheet does not travel:
 * sheet and dim crossfade in place.
 */
export function sheetFrame(p: number, height: number, drag: number, reduce: boolean): SheetFrame {
  'worklet';
  const clamped = Math.min(1, Math.max(0, p));
  const travel = height > 0 ? height : UNMEASURED_TRAVEL;
  const pull = Math.max(0, drag);
  if (reduce) {
    return { backdrop: clamped, translateY: 0, opacity: clamped };
  }
  // The dim follows a drag too, so letting go halfway reads as half closed.
  const dragShare = Math.min(1, pull / travel);
  return {
    backdrop: clamped * (1 - dragShare),
    translateY: (1 - clamped) * travel + pull,
    opacity: 1,
  };
}

/** Whether a released downward drag should close the sheet. */
export function shouldDismiss(drag: number, velocity: number, height: number): boolean {
  'worklet';
  const travel = height > 0 ? height : UNMEASURED_TRAVEL;
  if (velocity > DISMISS_VELOCITY && drag > 8) return true;
  return drag > travel * DISMISS_SHARE;
}
