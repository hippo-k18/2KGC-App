/**
 * The server half of "Approve questions automatically" (T597).
 *
 * A phone on a build that knows the switch files its question `approved`
 * itself, and the rules allow that only on a switched-on session. A phone on
 * an older build (build 12 and before) still files `pending`. This sweep is
 * what makes those appear too: on every 5-second tick of the dashboard's poll
 * timer (`POST /api/cron/polls`, through `runLiveTallyLoop`'s `onTick`) it
 * approves the pending questions on switched-on sessions that were asked
 * since the switch went on. It needs no timer of its own.
 *
 * ── Bounded ─────────────────────────────────────────────────────────────────
 *
 * - At most `MAX_SESSIONS` switched-on sessions are read per tick.
 * - Per session, the query asks only for `state == 'pending'` AND
 *   `createdAt >= qaAutoApproveFrom`, oldest first, so the backlog from
 *   before the switch is never read, let alone re-read every tick. That needs
 *   the composite index `questions (state ASC, createdAt ASC)` in
 *   `firestore.indexes.json`; the emulator does not enforce it.
 * - At most `MAX_APPROVALS` approvals per tick in total, run
 *   `CONCURRENCY` at a time. A burst larger than that drains over the next
 *   ticks, a few seconds apart.
 * - A time budget (`budgetMs`, default 3 s, under the 5-second tick): once it
 *   is spent no new read or approval is started. The loop never waits on the
 *   sweep anyway (see `runLiveTallyLoop`), so a slow sweep only skips its own
 *   next turn.
 *
 * With no session switched on a tick costs one read, the query that finds none.
 *
 * ── Safe against moderators and other hosts ─────────────────────────────────
 *
 * Each approval is a transaction that re-reads the question (still `pending`)
 * and the session (switch still on). A moderator who hides it, or turns the
 * switch off, in the same second wins. If blue and green both tick during a
 * deploy, the loser of each race finds the question already approved and
 * counts it as `skipped`, not `failed`.
 *
 * firebase-admin sentinels are never built here (AGENTS.md gotcha 8).
 */
import type { Firestore } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID, SUBCOLLECTIONS } from '@kgc/shared';

export const AUTO_APPROVE_MAX_SESSIONS = 50;
export const AUTO_APPROVE_MAX_PER_TICK = 100;
const CONCURRENCY = 10;

export interface AutoApproveTickResult {
  /** Switched-on sessions of this event looked at. */
  sessions: number;
  /** Questions approved this tick. */
  approved: number;
  /** Already moved by someone else (a moderator, the other host), or the switch went off. */
  skipped: number;
  /** Real errors: a failed read or write. */
  failed: number;
}

type Outcome = 'approved' | 'skipped';

export async function autoApproveQuestions(
  db: Firestore,
  opts: { eventId?: string; maxPerTick?: number; maxSessions?: number; budgetMs?: number; now?: () => number } = {},
): Promise<AutoApproveTickResult> {
  const eventId = opts.eventId ?? EVENT_ID;
  const now = opts.now ?? Date.now;
  const deadline = now() + (opts.budgetMs ?? 3_000);
  let room = opts.maxPerTick ?? AUTO_APPROVE_MAX_PER_TICK;
  const result: AutoApproveTickResult = { sessions: 0, approved: 0, skipped: 0, failed: 0 };

  const snap = await db
    .collection(COLLECTIONS.sessions)
    .where('qaAutoApprove', '==', true)
    .limit(opts.maxSessions ?? AUTO_APPROVE_MAX_SESSIONS)
    .get();

  for (const s of snap.docs) {
    if (room <= 0 || now() >= deadline) break;
    const session = s.data() as { eventId?: string; qaAutoApproveFrom?: unknown };
    if (session.eventId !== eventId) continue;
    result.sessions++;
    const from = session.qaAutoApproveFrom;
    if (!from) continue;

    let pending;
    try {
      pending = await s.ref
        .collection(SUBCOLLECTIONS.questions)
        .where('state', '==', 'pending')
        .where('createdAt', '>=', from)
        .orderBy('createdAt', 'asc')
        .limit(room)
        .get();
    } catch {
      result.failed++;
      continue;
    }

    const refs = pending.docs.map((d) => d.ref);
    for (let i = 0; i < refs.length && now() < deadline; i += CONCURRENCY) {
      const batch = refs.slice(i, i + CONCURRENCY);
      room -= batch.length;
      const outcomes = await Promise.all(
        batch.map((ref) =>
          db
            .runTransaction<Outcome>(async (tx) => {
              const [q, sess] = await Promise.all([tx.get(ref), tx.get(s.ref)]);
              if (q.get('state') !== 'pending' || sess.get('qaAutoApprove') !== true) return 'skipped';
              tx.update(ref, { state: 'approved', answered: false });
              return 'approved';
            })
            .catch(() => 'failed' as const),
        ),
      );
      for (const o of outcomes) result[o]++;
    }
  }
  return result;
}
