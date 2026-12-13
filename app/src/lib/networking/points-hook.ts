/**
 * A seam for engagement points (T555), which is not on this branch yet.
 *
 * Contact exchange calls `notePoints('connection')` after a connection is
 * made, and the booth passport `notePoints('passport-stamp')` after a booth
 * code stamps a passport for the first time (T566). Until the leaderboard lands nothing listens; when it does, one line in
 * its toast wiring (`setPointsListener(notePoints)` from T555's
 * `lib/engagement/points-events.ts`) routes these through it. Points are never
 * scored here: T555 recomputes them on the server from the documents.
 */
export type NetworkingPointsAction = 'connection' | 'passport-stamp';

let listener: ((action: NetworkingPointsAction) => void) | null = null;

export function setPointsListener(next: ((action: NetworkingPointsAction) => void) | null): void {
  listener = next;
}

export function notePoints(action: NetworkingPointsAction): void {
  try {
    listener?.(action);
  } catch {
    /* a toast must never break the action that earned it */
  }
}
