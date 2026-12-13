import { doc } from 'firebase/firestore';

import {
  COLLECTIONS,
  ENGAGEMENT_BOARD_DOC,
  parseGamification,
  type EngagementBoardDoc,
  type EngagementScoreDoc,
  type GamificationSettings,
} from '@kgc/shared';

import { useAuth } from '@/lib/auth/auth-provider';
import { getDb } from '@/lib/firebase/client';
import { useDocument } from '@/lib/data/use-document';

/**
 * Gamification on the phone (T555): read-only. The server recomputes scores
 * from what people did and writes `engagementScores/{uid}` and the public
 * board; nothing here can move a score. See `packages/shared/src/engagement.ts`.
 */

/** `settings/gamification`, parsed. Off until the document says otherwise. */
export function useGamification(): { settings: GamificationSettings; loading: boolean } {
  const { user } = useAuth();
  const { data, loading } = useDocument<GamificationSettings>(
    () => (user ? doc(getDb(), COLLECTIONS.settings, 'gamification') : null),
    [user?.uid],
    (_id, d) => parseGamification(d?.values),
  );
  return { settings: data ?? parseGamification(null), loading };
}

/** My own score. Private to me by rule. Null before the first recompute. */
export function useMyScore() {
  const { user } = useAuth();
  const { data, loading } = useDocument<EngagementScoreDoc>(
    () => (user ? doc(getDb(), COLLECTIONS.engagementScores, user.uid) : null),
    [user?.uid],
    (_id, d) => d as EngagementScoreDoc,
  );
  return { score: data, loading };
}

/** The public top 50, names already resolved and opted-out people left off. */
export function useLeaderboard() {
  const { user } = useAuth();
  const { data, loading, error, retry } = useDocument<EngagementBoardDoc>(
    () => (user ? doc(getDb(), COLLECTIONS.engagementBoard, ENGAGEMENT_BOARD_DOC) : null),
    [user?.uid],
    (_id, d) => d as EngagementBoardDoc,
  );
  return { board: data, loading, error, retry };
}
