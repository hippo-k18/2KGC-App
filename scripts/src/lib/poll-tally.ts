/**
 * The live poll tally (T569), in place of the `tallyPoll` Cloud Function that
 * was never deployed.
 *
 * The dashboard's `POST /api/cron/polls` runs `runLiveTallyLoop()` once a
 * minute from the droplet's `kgc-polls-cron.timer`. Each run ticks every
 * `LIVE_TALLY_EVERY_MS` (5 seconds) for most of the minute, so the number on
 * attendees' phones follows the votes with a few seconds' lag while a poll is
 * open, with nobody keeping a room view open and nobody pressing a button.
 *
 * ── Which polls ─────────────────────────────────────────────────────────────
 *
 * Open polls with `liveResults` on. A poll with live results off is meant to
 * be revealed at the end, so the timer leaves it alone and "Publish the count"
 * on Live Polling stays the way to reveal it. Closing a live poll on the
 * dashboard publishes the final count at once (`setPollOpenAction`), so the
 * last votes before the close are never left out.
 *
 * ── Cost ────────────────────────────────────────────────────────────────────
 *
 * A tick reads the open polls with one collection-group query (one read when
 * none is open), then counts each live poll with `count()` aggregations: one
 * for the voters and one `array-contains` per option. An aggregation is billed
 * one read per 1,000 index entries, so a keynote poll with a thousand voters
 * and four options costs about five reads a tick, not a thousand. Nothing is
 * written unless the count moved, apart from a once-a-minute restamp of an
 * open poll that has votes (`shouldWriteTally`), and each write is one
 * document that every phone on that session's screen re-reads.
 *
 * The query needs the collection-group single-field index on `polls.open`
 * (`firestore.indexes.json` fieldOverrides). The emulator does not enforce it.
 *
 * firebase-admin sentinels are never built here (AGENTS.md gotcha 8): the
 * dashboard calls this with its own store, so `talliesUpdatedAt` is a `Date`.
 */
import type { DocumentReference, Firestore } from 'firebase-admin/firestore';
import {
  EVENT_ID,
  LIVE_TALLY_EVERY_MS,
  SUBCOLLECTIONS,
  shouldWriteTally,
  type PollDoc,
  type TallyResult,
} from '@kgc/shared';

export interface TallyTickResult {
  /** Open polls of this event. */
  open: number;
  /** Of those, with live results on. */
  live: number;
  /** Polls whose tally was written this tick. */
  written: number;
  /** Polls that could not be counted (deleted mid-tick, a failed read). */
  failed: number;
}

function millis(t: unknown): number | null {
  const v = t as { toMillis?: () => number } | null | undefined;
  return typeof v?.toMillis === 'function' ? v.toMillis() : null;
}

/** Count one poll's ballots with aggregations. Never reads a ballot. */
export async function countPoll(
  pollRef: DocumentReference,
  options: PollDoc['options'] | undefined,
): Promise<TallyResult> {
  const votes = pollRef.collection(SUBCOLLECTIONS.votes);
  const [total, ...perOption] = await Promise.all([
    votes.count().get(),
    ...(options ?? []).map((o) => votes.where('optionIds', 'array-contains', o.id).count().get()),
  ]);
  const tallies: Record<string, number> = {};
  (options ?? []).forEach((o, i) => {
    tallies[o.id] = perOption[i].data().count;
  });
  return { tallies, totalVotes: total.data().count };
}

/** One tick: recount every open live poll and write the ones that moved. */
export async function tallyLivePolls(
  db: Firestore,
  opts: { now?: number; eventId?: string } = {},
): Promise<TallyTickResult> {
  const eventId = opts.eventId ?? EVENT_ID;
  const snap = await db.collectionGroup(SUBCOLLECTIONS.polls).where('open', '==', true).get();

  const result: TallyTickResult = { open: 0, live: 0, written: 0, failed: 0 };
  await Promise.all(
    snap.docs.map(async (d) => {
      const poll = d.data() as PollDoc;
      if (poll.eventId !== eventId) return;
      result.open++;
      if (!poll.liveResults) return;
      result.live++;
      try {
        const counted = await countPoll(d.ref, poll.options);
        const now = opts.now ?? Date.now();
        if (
          !shouldWriteTally({
            stored: poll,
            counted,
            talliedAtMs: millis(poll.talliesUpdatedAt),
            nowMs: now,
          })
        ) {
          return;
        }
        // `update`, not a merge: it replaces the whole `tallies` map, so a key
        // for an option that has since been removed does not linger. It also
        // fails on a poll deleted since the query, rather than recreating it.
        await d.ref.update({ ...counted, talliesUpdatedAt: new Date(now) });
        result.written++;
      } catch {
        result.failed++;
      }
    }),
  );
  return result;
}

export interface TallyLoopResult {
  ticks: number;
  written: number;
  failed: number;
  /** The most polls that were live in any one tick. */
  maxLive: number;
  /** What `onTick` returned, summed over the ticks (T597: questions auto-approved). */
  extra: number;
}

/**
 * Tick for `durationMs`, every `everyMs`. The timer starts one run a minute
 * and systemd never starts a second while the first is still going, so runs
 * cannot overlap on one host. Two hosts (blue and green during a deploy) could
 * both tick for a minute: harmless, since a tick only writes what it counted.
 */
export async function runLiveTallyLoop(
  db: Firestore,
  opts: {
    durationMs?: number;
    everyMs?: number;
    eventId?: string;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
    /**
     * Other work on the same tick (T597: the Q&A auto-approve sweep), so it
     * shares this timer instead of needing its own. It never holds up the
     * tally: it is started beside the tick and not awaited, a new one is
     * started only once the last has finished (a slow one skips ticks rather
     * than piling up), and the loop waits for the last one only after the
     * final tick. The hook is expected to bound itself in time (the sweep
     * stops starting work after its deadline). A throw counts as 0.
     */
    onTick?: () => Promise<number>;
  } = {},
): Promise<TallyLoopResult> {
  const everyMs = Math.max(1_000, opts.everyMs ?? LIVE_TALLY_EVERY_MS);
  const durationMs = Math.max(0, opts.durationMs ?? 55_000);
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  const start = now();
  const out: TallyLoopResult = { ticks: 0, written: 0, failed: 0, maxLive: 0, extra: 0 };
  let inFlight: Promise<void> | null = null;
  const startHook = () => {
    if (!opts.onTick || inFlight) return;
    inFlight = opts
      .onTick()
      .catch(() => 0)
      .then((n) => {
        out.extra += n;
        inFlight = null;
      });
  };
  for (;;) {
    const tickStart = now();
    startHook();
    const r = await tallyLivePolls(db, { now: tickStart, eventId: opts.eventId });
    out.ticks++;
    out.written += r.written;
    out.failed += r.failed;
    out.maxLive = Math.max(out.maxLive, r.live);
    const next = tickStart + everyMs;
    if (next - start >= durationMs) break;
    await sleep(Math.max(0, next - now()));
  }
  if (inFlight) await inFlight;
  return out;
}
