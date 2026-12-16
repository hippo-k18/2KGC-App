/**
 * The server half of "Approve questions automatically" (T597).
 *
 * A phone on a build that knows the switch files its question `approved`
 * itself, and the rules allow that only on a switched-on session. A phone on
 * an older build (build 12 and before) still files `pending`. This sweep is
 * what makes those appear too: every few seconds it approves the pending
 * questions on switched-on sessions that were asked since the switch went on.
 *
 * It runs inside the dashboard's `POST /api/cron/polls`, beside the live poll
 * tally, on the tally's 5-second tick (`runLiveTallyLoop`'s `onTick`), so it
 * needs no timer of its own. With no session switched on a tick costs one
 * read, the query that finds none.
 *
 * Only `pending` becomes `approved`. A hidden question stays hidden, and a
 * question asked before the switch went on stays for a moderator
 * (`sweepShouldApprove` in `@kgc/shared`). The update is conditional on the
 * question still being pending, so a moderator who hides it in the same
 * second wins.
 *
 * firebase-admin sentinels are never built here (AGENTS.md gotcha 8).
 */
import type { Firestore } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID, SUBCOLLECTIONS, sweepShouldApprove } from '@kgc/shared';

export interface AutoApproveTickResult {
  /** Sessions of this event with the switch on. */
  sessions: number;
  /** Questions approved this tick. */
  approved: number;
  /** Questions that could not be approved (moved by someone else, a failed write). */
  failed: number;
}

function millis(t: unknown): number | null {
  const v = t as { toMillis?: () => number } | null | undefined;
  return typeof v?.toMillis === 'function' ? v.toMillis() : null;
}

export async function autoApproveQuestions(
  db: Firestore,
  opts: { eventId?: string } = {},
): Promise<AutoApproveTickResult> {
  const eventId = opts.eventId ?? EVENT_ID;
  const result: AutoApproveTickResult = { sessions: 0, approved: 0, failed: 0 };
  const snap = await db.collection(COLLECTIONS.sessions).where('qaAutoApprove', '==', true).get();

  await Promise.all(
    snap.docs.map(async (s) => {
      const session = s.data() as { eventId?: string; qaAutoApproveFrom?: unknown };
      if (session.eventId !== eventId) return;
      result.sessions++;
      const fromMs = millis(session.qaAutoApproveFrom);
      if (fromMs === null) return;
      const pending = await s.ref.collection(SUBCOLLECTIONS.questions).where('state', '==', 'pending').get();
      await Promise.all(
        pending.docs.map(async (q) => {
          const d = q.data() as { state?: string; createdAt?: unknown };
          if (!sweepShouldApprove({ autoApprove: true, fromMs, state: d.state, createdAtMs: millis(d.createdAt) })) {
            return;
          }
          try {
            await db.runTransaction(async (tx) => {
              const now = await tx.get(q.ref);
              if (now.get('state') !== 'pending') throw new Error('moved');
              tx.update(q.ref, { state: 'approved', answered: false });
            });
            result.approved++;
          } catch {
            result.failed++;
          }
        }),
      );
    }),
  );
  return result;
}
