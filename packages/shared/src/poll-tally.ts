/**
 * Live polling, the parts every surface has to agree on (T569): how ballots
 * become the published `tallies`, when the server should rewrite them, and
 * what a valid ballot is.
 *
 * The server tally (`scripts/src/lib/poll-tally.ts`, run by the dashboard's
 * `/api/cron/polls` on a droplet timer) replaces the `tallyPoll` Cloud
 * Function, which was never deployed. The app checks a ballot with
 * `ballotProblem()` before it writes, and `firestore.rules` checks the same
 * thing again, because the rules are the boundary and this is the courtesy.
 *
 * Plain TypeScript: no Firestore import.
 */

export interface PollOptionLike {
  id: string;
  label?: string;
}

export interface TallyResult {
  /** One key per current option, zero included. */
  tallies: Record<string, number>;
  /** Voters, not answers: a multi-answer ballot is one vote. */
  totalVotes: number;
}

/** How often the timer recounts while a poll with live results is open. */
export const LIVE_TALLY_EVERY_MS = 5_000;

/**
 * How long an unchanged count may go unrestamped while the poll is open.
 *
 * The app shows the result only once the tally is newer than the reader's own
 * ballot (`tallyState` in `app/src/lib/data/qa-core.ts`). Two people swapping
 * their answers inside one tick leave every number where it was, so nothing
 * would be written and both would see "Counting…" until the next real change.
 * Restamping an unchanged count once a minute bounds that wait, at the cost of
 * one poll-document write a minute while voting is open.
 */
export const LIVE_TALLY_HEARTBEAT_MS = 60_000;

/**
 * Count ballots against the poll's current options.
 *
 * Seeded from `options` so an option nobody picked publishes a zero rather
 * than no key, and a ballot naming an option that has since been removed adds
 * nothing (the same rule as the old `tallyPoll`).
 */
export function tallyBallots(
  options: readonly PollOptionLike[] | undefined,
  ballots: readonly { optionIds?: readonly string[] | null }[],
): TallyResult {
  const tallies: Record<string, number> = {};
  for (const o of options ?? []) tallies[o.id] = 0;
  for (const b of ballots) {
    for (const id of new Set(b.optionIds ?? [])) {
      if (Object.hasOwn(tallies, id)) tallies[id] += 1;
    }
  }
  return { tallies, totalVotes: ballots.length };
}

/** Same numbers, same option keys. */
export function sameTally(
  a: { tallies?: Record<string, number> | null; totalVotes?: number | null },
  b: TallyResult,
): boolean {
  if ((a.totalVotes ?? 0) !== b.totalVotes) return false;
  const left = a.tallies ?? {};
  const keys = Object.keys(b.tallies);
  if (Object.keys(left).length !== keys.length) return false;
  return keys.every((k) => left[k] === b.tallies[k]);
}

/**
 * Whether the timer should write this count.
 *
 * A changed count is always written. An unchanged one is restamped only when
 * the last stamp is older than the heartbeat, and never for a poll that nobody
 * has voted in (there is no reader waiting on a ballot).
 */
export function shouldWriteTally(input: {
  stored: { tallies?: Record<string, number> | null; totalVotes?: number | null };
  counted: TallyResult;
  talliedAtMs: number | null;
  nowMs: number;
}): boolean {
  if (!sameTally(input.stored, input.counted)) return true;
  if (input.talliedAtMs === null) return true;
  if (input.counted.totalVotes === 0) return false;
  return input.nowMs - input.talliedAtMs >= LIVE_TALLY_HEARTBEAT_MS;
}

/**
 * Why a ballot would be refused, or null. Mirrors `validBallot()` in
 * `firestore.rules`.
 */
export function ballotProblem(
  poll: { open?: boolean; multiSelect?: boolean; options?: readonly PollOptionLike[] },
  optionIds: readonly string[],
): string | null {
  if (!poll.open) return 'This poll is closed.';
  if (optionIds.length === 0) return 'Choose an answer.';
  if (new Set(optionIds).size !== optionIds.length) return 'An answer is listed twice.';
  if (!poll.multiSelect && optionIds.length > 1) return 'This poll takes one answer.';
  const known = new Set((poll.options ?? []).map((o) => o.id));
  if (!optionIds.every((id) => known.has(id))) return 'That answer is not on this poll.';
  return null;
}

/**
 * The next selection after a tap. A single-answer poll replaces; a
 * multi-answer poll toggles, keeping the poll's own option order.
 */
export function toggleChoice(
  options: readonly PollOptionLike[],
  selected: readonly string[],
  optionId: string,
  multiSelect: boolean,
): string[] {
  if (!multiSelect) return [optionId];
  const next = new Set(selected);
  if (next.has(optionId)) next.delete(optionId);
  else next.add(optionId);
  return options.map((o) => o.id).filter((id) => next.has(id));
}

/** A share of the voters, 0 to 100, rounded. 0 when nobody has voted. */
export function pollPercent(count: number, totalVotes: number): number {
  if (!totalVotes || totalVotes <= 0) return 0;
  return Math.round((count / totalVotes) * 100);
}
