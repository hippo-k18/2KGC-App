import { notePoints as noteEngagement } from '@/lib/engagement/points-events';
import type { EngagementAction } from '@kgc/shared';

/**
 * Contact exchange (T563) and the booth passport (T566) report what just
 * happened here, and it goes to the points toast (T555) as the action the
 * leaderboard scores it under: an accepted connection is a saved contact, a
 * fresh booth stamp is a booth visit. Points are never scored here: the server
 * recomputes them from `connections` and `passportStamps`.
 */
export type NetworkingPointsAction = 'connection' | 'passport-stamp';

const SCORED_AS: Record<NetworkingPointsAction, EngagementAction> = {
  connection: 'connection',
  'passport-stamp': 'boothStamp',
};

export function notePoints(action: NetworkingPointsAction): void {
  noteEngagement(SCORED_AS[action]);
}
