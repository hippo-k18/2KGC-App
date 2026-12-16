/**
 * "Approve questions automatically" (T597): a per-session switch that lets a
 * new Q&A question go straight onto the board with no moderator step.
 * Moderators can still hide a question afterwards.
 *
 * Two fields on `sessions/{id}`, written only by the dashboard:
 *
 * - `qaAutoApprove`: the switch. Absent means off, so every session written
 *   before this existed keeps the moderated queue.
 * - `qaAutoApproveFrom`: when it was last turned on. Only questions asked from
 *   then on are approved by the server sweep below, so turning the switch on
 *   does not release a backlog a moderator has not read.
 *
 * Two ways a question becomes approved while the switch is on:
 *
 * 1. A phone that knows about the switch files it `approved` itself, and
 *    `firestore.rules` allows that only when the session says
 *    `qaAutoApprove == true`. That is instant.
 * 2. A phone on an older build still files it `pending`. The dashboard's
 *    once-a-minute poll timer also sweeps pending questions on switched-on
 *    sessions every few seconds (`scripts/src/lib/qa-auto-approve.ts`), so
 *    those appear a few seconds later.
 *
 * The word filter applies either way: it is on the create rule, whatever the
 * state.
 */

/** Whether a session approves new questions automatically. Absent means no. */
export function qaAutoApproveFor(session: { qaAutoApprove?: boolean | null }): boolean {
  return session.qaAutoApprove === true;
}

/** The state a new question is filed in, given the session's switch. */
export function newQuestionState(session: { qaAutoApprove?: boolean | null }): "pending" | "approved" {
  return qaAutoApproveFor(session) ? "approved" : "pending";
}

/**
 * Whether the server sweep should approve this question.
 *
 * Only `pending`, never `hidden`: a moderator who hid a question has decided.
 * Only questions asked at or after the switch went on (`fromMs`); a missing
 * `fromMs` approves nothing, because "since when" is unknown and the safe
 * answer is to leave the queue to a person. A question with no `createdAt` yet
 * (a server timestamp still resolving) waits for the next tick.
 */
export function sweepShouldApprove(input: {
  autoApprove: boolean;
  fromMs: number | null;
  state: string | undefined;
  createdAtMs: number | null;
}): boolean {
  return (
    input.autoApprove &&
    input.fromMs !== null &&
    input.state === "pending" &&
    input.createdAtMs !== null &&
    input.createdAtMs >= input.fromMs
  );
}
