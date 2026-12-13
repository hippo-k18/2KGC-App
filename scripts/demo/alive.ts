/**
 * Makes the Demo Conference's sample people answer, without Cloud Functions
 * (the demo project is on Spark). Meant for a cron on the www droplet, once a
 * minute, under flock so two runs never overlap:
 *
 *   * * * * * flock -n /tmp/kgc-demo-alive.lock env DEMO_GOOGLE_APPLICATION_CREDENTIALS=/path/key.json \
 *       npx tsx scripts/demo/alive.ts --project kgc-demo-event
 *
 * Each run looks back `--lookback-minutes` (default 15) and:
 *   - DM to a sample person: a canned reply by role and interests, at most
 *     MAX_DM_REPLIES per thread, then a closing line;
 *   - new tester post: one or two sample reactions, a canned reply on ~1/3;
 *   - new tester Q&A question on today's sessions: approved if pending
 *     (nobody moderates the demo; `--no-approve` turns that off) and two to
 *     four sample upvotes;
 *   - a poll whose vote count differs from its tally: re-tallied (the
 *     `tallyPoll` function's job on live);
 *   - today's streamed talks: `streamState` (session and stream document)
 *     and `hasRecording` moved along with the clock, scheduled → live →
 *     ended with its recording up (T539, `planWatchClock` in watch.ts). Only
 *     a change is written, so an idle minute costs nothing extra.
 *   - nothing streamed live and nothing due within 75 minutes (evening,
 *     night, a new date): the programme is re-anchored so today's 10:00
 *     block starts at the top of this hour (`runReanchor` in seed.ts, T550).
 *     Sessions, watch links and event dates only; about 120 writes, a few
 *     times a day. This is what keeps something live at any hour;
 *   - a tester's new account: one first message from a sample attendee
 *     (T550), so Messages has a conversation to answer;
 *   - session chat (T564): each of today's talks has a scripted chat timed
 *     against its start (chat.ts); a line is written in the first run after
 *     its time, so the chat of a live talk fills up while it runs;
 *   - the leaderboard (T555): `recomputeEngagement()` with the sample
 *     people's made-up day (engagement.ts), at most every ten minutes after a
 *     tester posted, asked, voted or messaged, and at least hourly
 *     (`shouldRecompute`). About 450 reads each, so 10k to 20k a day.
 * Every canned text ends "(auto-reply)". Idempotent: what it handled is kept
 * in `demoAlive/state` (server-only, no rules match), so a retry or an
 * overlapping lookback never answers twice. `--dry-run` writes nothing.
 *
 * Reads per idle run: the state, the three lookback queries, one per Q&A
 * session (7) and one count per poll (3), about 13, so about 19k a day at one
 * run a minute against Spark's 50k. Today's session list is re-read hourly,
 * and the watch clock works from that cached list: no extra reads, and a
 * write only at the start and end of each talk (two documents each).
 * A hard reset deletes `demoAlive/state`, which resets every counter.
 */
import { pathToFileURL } from 'node:url';

import { COLLECTIONS, EVENT_ID, SUBCOLLECTIONS, WATCH_STREAM_DOC, threadIdFor, threadPreview } from '@kgc/shared';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';

import {
  ALIVE_STATE_PATH,
  MAX_DM_REPLIES,
  isFakeUid,
  needsReanchor,
  planDm,
  planWelcome,
  planPost,
  planUpvotes,
  pruneHandled,
  type ThreadView,
} from './alive-core.js';
import { recomputeEngagement } from '../src/lib/engagement.js';
import { localToday } from './dates.js';
import { demoEngagementEvents, shouldRecompute } from './engagement.js';
import { chatDue } from './chat.js';
import { demoAdminFromProcess, type DemoAdmin } from './guard.js';
import { DEFAULT_PHOTO_ORIGIN, buildDemoPlan, type FakePerson } from './plan.js';
import { runReanchor } from './seed.js';
import { planWatchClock, watchPath, type WatchClockEntry } from './watch.js';

const LEASE_MS = 50_000;

interface LiveSessions {
  day: string;
  at: number;
  qa: string[];
  polls: string[];
  /**
   * Today's sessions with a stream (the session carries `streamState`): their
   * times and the watch flags last written, keyed by session id. Server-only,
   * in `demoAlive/state` with the rest.
   */
  watch?: Record<string, WatchClockEntry>;
}

interface AliveState {
  handled: Record<string, number>;
  liveSessions?: LiveSessions;
  dmReplies: Record<string, number>;
  leaseUntil?: number;
  lastRunAt?: number;
  /** When the programme was last re-anchored to now (T550). */
  lastAnchorAt?: number;
  /** The last leaderboard recompute, epoch ms. */
  engagementAt?: number;
  /** The newest tester post, question, DM or ballot any run has seen, epoch ms. */
  testerActivityAt?: number;
}

export interface AliveOptions {
  now?: Date;
  lookbackMinutes?: number;
  approve?: boolean;
  dryRun?: boolean;
  log?: (line: string) => void;
}

export interface AliveSummary {
  dmReplies: number;
  postReactions: number;
  postReplies: number;
  approved: number;
  upvotes: number;
  pollsTallied: number;
  watchChanges: number;
  welcomes: number;
  /** Sample chat lines that fell due this run (T564). */
  chatLines: number;
  /** The programme was moved so a talk is live now (T550). */
  reanchored: boolean;
  /** People ranked, when this run recomputed the leaderboard. */
  engagementRanked?: number;
  skipped?: string;
}

const millis = (v: unknown): number | undefined =>
  v && typeof (v as { toMillis?: unknown }).toMillis === 'function' ? (v as { toMillis(): number }).toMillis() : undefined;

async function claimLease(db: Firestore, nowMs: number, dryRun: boolean): Promise<AliveState | null> {
  const ref = db.doc(ALIVE_STATE_PATH);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const s = (snap.data() ?? {}) as Partial<AliveState>;
    if (!dryRun && (s.leaseUntil ?? 0) > nowMs) return null;
    if (!dryRun) tx.set(ref, { leaseUntil: nowMs + LEASE_MS }, { merge: true });
    return {
      handled: s.handled ?? {},
      dmReplies: s.dmReplies ?? {},
      lastRunAt: s.lastRunAt,
      liveSessions: s.liveSessions,
      lastAnchorAt: s.lastAnchorAt,
      engagementAt: s.engagementAt,
      testerActivityAt: s.testerActivityAt,
    };
  });
}

export async function runAlive(admin: DemoAdmin, opts: AliveOptions = {}): Promise<AliveSummary> {
  const { db } = admin;
  const now = opts.now ?? new Date();
  const nowMs = now.getTime();
  const log = opts.log ?? console.log;
  const dry = Boolean(opts.dryRun);
  const since = new Date(nowMs - (opts.lookbackMinutes ?? 15) * 60_000);
  const sum: AliveSummary = { dmReplies: 0, postReactions: 0, postReplies: 0, approved: 0, upvotes: 0, pollsTallied: 0, watchChanges: 0, welcomes: 0, chatLines: 0, reanchored: false };

  const state = await claimLease(db, nowMs, dry);
  if (!state) return { ...sum, skipped: 'another run holds the lease' };

  const plan = buildDemoPlan({ now, photoOrigin: DEFAULT_PHOTO_ORIGIN });
  const people = new Map<string, FakePerson>(plan.people.map((p) => [p.uid, p]));
  const attendees = plan.people.filter((p) => p.role === 'attendee').map((p) => p.uid);
  const handled = { ...state.handled };
  const dmReplies = { ...state.dmReplies };
  let testerActivityAt = state.testerActivityAt ?? 0;
  const sawTester = (uid: unknown, atMs: number | undefined) => {
    if (typeof uid === 'string' && !isFakeUid(uid) && atMs) testerActivityAt = Math.max(testerActivityAt, atMs);
  };

  // --- a first message for new testers (T550) ----------------------------
  // `users.createdAt` has the automatic single-field index. Team accounts
  // already have a seeded conversation; sample people are not testers.
  const teamUids = new Set(plan.team.map((t) => t.uid));
  const fakeAttendees = plan.people.filter((p) => p.role === 'attendee');
  const newUsers = await db.collection(COLLECTIONS.users).where('createdAt', '>=', since).get();
  for (const u of newUsers.docs) {
    if (teamUids.has(u.id) || u.get('messagingEnabled') === false) continue;
    const w = planWelcome(u.id, u.get('name'), fakeAttendees, handled);
    if (!w) continue;
    handled[w.key] = nowMs;
    sum.welcomes += 1;
    log(`welcome ${w.fakeUid} -> ${w.testerUid}`);
    if (dry) continue;
    const threadRef = db.collection(COLLECTIONS.threads).doc(threadIdFor(w.fakeUid, w.testerUid));
    const existing = await threadRef.get();
    if (existing.exists) continue;
    const msgRef = threadRef.collection(SUBCOLLECTIONS.messages).doc();
    const batch = db.batch();
    batch.set(threadRef, {
      eventId: EVENT_ID,
      participantIds: [w.fakeUid, w.testerUid].sort(),
      lastMessage: threadPreview(w.text),
      lastMessageAt: now,
      lastSenderId: w.fakeUid,
      lastMessageId: msgRef.id,
      unread: { [w.testerUid]: 1, [w.fakeUid]: 0 },
    });
    batch.set(msgRef, { senderId: w.fakeUid, body: w.text, sentAt: now });
    await batch.commit();
    // The welcome already introduced them: the first answer is the second line.
    dmReplies[threadRef.id] = Math.max(dmReplies[threadRef.id] ?? 0, 1);
  }

  // --- DMs to sample people ----------------------------------------------
  const threads = await db.collection(COLLECTIONS.threads).where('lastMessageAt', '>=', since).get();
  for (const doc of threads.docs) {
    const d = doc.data();
    const view: ThreadView = {
      id: doc.id,
      participantIds: d.participantIds ?? [],
      lastSenderId: d.lastSenderId,
      lastMessageId: d.lastMessageId,
      lastMessageAtMs: millis(d.lastMessageAt),
    };
    sawTester(view.lastSenderId, view.lastMessageAtMs);
    const dm = planDm(view, dmReplies[doc.id] ?? 0, handled, people);
    if (!dm) continue;
    handled[dm.key] = nowMs;
    // A tester who blocked this sample person gets nothing back.
    const blocked = await db
      .doc(`${COLLECTIONS.users}/${dm.testerUid}/${SUBCOLLECTIONS.blocks}/${dm.fakeUid}`)
      .get();
    if (blocked.exists) continue;
    dmReplies[doc.id] = (dmReplies[doc.id] ?? 0) + 1;
    sum.dmReplies += 1;
    log(`dm ${doc.id}: ${dm.fakeUid} -> ${dm.testerUid}${dm.final ? ' (closing)' : ''}`);
    if (dry) continue;
    const msgRef = doc.ref.collection(SUBCOLLECTIONS.messages).doc();
    const unread = (d.unread ?? {}) as Record<string, number>;
    const batch = db.batch();
    batch.set(msgRef, { senderId: dm.fakeUid, body: dm.text, sentAt: now });
    batch.set(
      doc.ref,
      {
        lastMessage: threadPreview(dm.text),
        lastMessageAt: now,
        lastSenderId: dm.fakeUid,
        lastMessageId: msgRef.id,
        unread: { [dm.testerUid]: (unread[dm.testerUid] ?? 0) + 1, [dm.fakeUid]: 0 },
      },
      { merge: true },
    );
    await batch.commit();
  }

  // --- new posts by testers ------------------------------------------------
  const posts = await db.collection(COLLECTIONS.communityPosts).where('createdAt', '>=', since).get();
  for (const doc of posts.docs) {
    const d = doc.data();
    if (d.status !== 'visible') continue;
    sawTester(d.authorId, millis(d.createdAt));
    const p = planPost({ id: doc.id, authorId: d.authorId, category: d.category }, attendees, handled);
    if (!p) continue;
    handled[p.key] = nowMs;
    sum.postReactions += p.reactions.length;
    if (p.reply) sum.postReplies += 1;
    log(`post ${doc.id}: ${p.reactions.length} reactions${p.reply ? ' + reply' : ''}`);
    if (dry) continue;
    const batch = db.batch();
    for (const r of p.reactions) {
      batch.set(doc.ref.collection(SUBCOLLECTIONS.reactions).doc(r.id), { uid: r.uid, emoji: r.emoji, createdAt: now });
    }
    if (p.reply) {
      batch.set(doc.ref.collection(SUBCOLLECTIONS.replies).doc(), {
        authorId: p.reply.uid,
        body: p.reply.body,
        status: 'visible',
        createdAt: new Date(nowMs + 1000),
      });
    }
    await batch.commit();
    // The counters the triggers own on live; the app counts the subcollections itself.
    const [reactions, replies] = await Promise.all([
      doc.ref.collection(SUBCOLLECTIONS.reactions).count().get(),
      doc.ref.collection(SUBCOLLECTIONS.replies).count().get(),
    ]);
    await doc.ref.update({ reactionCount: reactions.data().count, replyCount: replies.data().count });
  }

  // --- today's Q&A and polls ---------------------------------------------
  // Which of today's sessions take Q&A or polls, cached in the state for an
  // hour so an idle minute does not re-read the whole day's agenda.
  const readLive = async (): Promise<LiveSessions> => {
    const today = localToday(now);
    const snap = await db.collection(COLLECTIONS.sessions).where('day', '==', today).get();
    const watch: Record<string, WatchClockEntry> = {};
    for (const d of snap.docs) {
      const state = d.get('streamState');
      const startsAtMs = millis(d.get('startsAt'));
      const endsAtMs = millis(d.get('endsAt'));
      if (!state || startsAtMs === undefined || endsAtMs === undefined) continue;
      watch[d.id] = { startsAtMs, endsAtMs, streamState: state, hasRecording: d.get('hasRecording') === true };
    }
    return {
      day: today,
      at: nowMs,
      qa: snap.docs.filter((d) => d.get('qaEnabled') === true).map((d) => d.id),
      polls: snap.docs.filter((d) => d.get('pollsEnabled') === true).map((d) => d.id),
      watch,
    };
  };
  let live = state.liveSessions;
  if (!live || live.day !== localToday(now) || nowMs - live.at > 3_600_000 || !live.watch) live = await readLive();

  // --- always something on (T550) -------------------------------------------
  // Nothing streamed is live or due within the lookahead: the evening, the
  // night, or a new date. Move the programme so today's 10:00 block starts at
  // the top of this hour (the anchored reset's clock), then read it again.
  let lastAnchorAt = state.lastAnchorAt;
  if (needsReanchor(live.watch, nowMs, lastAnchorAt)) {
    log('re-anchor: nothing live or coming up, moving the programme to now');
    if (!dry) {
      await runReanchor(admin, now);
      lastAnchorAt = nowMs;
      sum.reanchored = true;
      live = await readLive();
    }
  }

  // --- the watch clock ------------------------------------------------------
  // Both places the state lives move together: the session's flags (agenda,
  // Watch list) and the stream document's `state` (the player panel). Written
  // as `stampSession()` writes them: `hasRecording` true or deleted.
  const watchClock = { ...(live.watch ?? {}) };
  for (const c of planWatchClock(watchClock, nowMs)) {
    sum.watchChanges += 1;
    log(`watch ${c.sessionId}: ${c.from.streamState} -> ${c.to.streamState}${c.to.hasRecording ? ', recording up' : ''}`);
    if (dry) continue;
    const batch = db.batch();
    batch.update(db.collection(COLLECTIONS.sessions).doc(c.sessionId), {
      streamState: c.to.streamState,
      hasRecording: c.to.hasRecording ? true : FieldValue.delete(),
      updatedAt: now,
    });
    batch.update(db.doc(watchPath(c.sessionId, WATCH_STREAM_DOC)), { state: c.to.streamState, updatedAt: now });
    try {
      await batch.commit();
      watchClock[c.sessionId] = { ...watchClock[c.sessionId], ...c.to };
    } catch (err) {
      // A session or stream deleted under us (a reset mid-run): re-read the
      // day next time rather than retrying a write that cannot land.
      log(`watch ${c.sessionId}: not written (${(err as Error).message})`);
      live = { ...live, at: 0 };
    }
  }
  live = { ...live, watch: watchClock };

  // --- session chat (T564) --------------------------------------------------
  // Each of today's talks has a fixed script timed against its start
  // (chat.ts); a line is written in the first run after its time, so a live
  // chat fills up as the talk goes. Fixed ids: a retry or overlap rewrites
  // the same document. A re-anchor has already written the due lines.
  const chatFrom = sum.reanchored ? nowMs : (state.lastRunAt ?? since.getTime());
  const chatLines = chatDue(
    Object.entries(live.watch ?? {}).map(([id, w]) => ({ id, startsAtMs: w.startsAtMs, endsAtMs: w.endsAtMs })),
    chatFrom,
    nowMs,
  );
  sum.chatLines = chatLines.length;
  if (chatLines.length) log(`chat: ${chatLines.length} lines`);
  if (!dry) {
    for (let i = 0; i < chatLines.length; i += 400) {
      const batch = db.batch();
      for (const w of chatLines.slice(i, i + 400)) batch.set(db.doc(w.path), w.data);
      await batch.commit();
    }
  }
  for (const sid of [...new Set([...live.qa, ...live.polls])]) {
    const s = { id: sid, ref: db.collection(COLLECTIONS.sessions).doc(sid) };
    if (live.qa.includes(sid)) {
      const qs = await s.ref.collection(SUBCOLLECTIONS.questions).where('createdAt', '>=', since).get();
      for (const q of qs.docs) {
        const qd = q.data();
        if (qd.state === 'hidden') continue;
        sawTester(qd.authorId, millis(qd.createdAt));
        const up = planUpvotes(q.id, qd.authorId, attendees, handled);
        if (!up) continue;
        handled[up.key] = nowMs;
        const approve = opts.approve !== false && qd.state === 'pending';
        if (approve) sum.approved += 1;
        sum.upvotes += up.uids.length;
        log(`question ${s.id}/${q.id}: ${up.uids.length} upvotes${approve ? ', approved' : ''}`);
        if (dry) continue;
        const batch = db.batch();
        for (const uid of up.uids) {
          batch.set(q.ref.collection(SUBCOLLECTIONS.upvotes).doc(uid), { uid, createdAt: now });
        }
        if (approve) batch.update(q.ref, { state: 'approved' });
        await batch.commit();
        const n = (await q.ref.collection(SUBCOLLECTIONS.upvotes).count().get()).data().count;
        await q.ref.update({ upvoteCount: n });
      }
    }
    if (live.polls.includes(sid)) {
      const polls = await s.ref.collection(SUBCOLLECTIONS.polls).get();
      for (const poll of polls.docs) {
        // `votes.createdAt` has its single-field index switched off
        // (firestore.indexes.json), so "votes newer than the tally" cannot be
        // queried in production. A count is one read; a changed vote that
        // keeps the count the same waits for the next new vote.
        const n = (await poll.ref.collection(SUBCOLLECTIONS.votes).count().get()).data().count;
        if (n === poll.get('totalVotes')) continue;
        sum.pollsTallied += 1;
        testerActivityAt = Math.max(testerActivityAt, nowMs);
        log(`poll ${s.id}/${poll.id}: re-tally`);
        if (dry) continue;
        const options = (poll.get('options') ?? []) as { id: string }[];
        const tallies: Record<string, number> = Object.fromEntries(options.map((o) => [o.id, 0]));
        const votes = await poll.ref.collection(SUBCOLLECTIONS.votes).get();
        for (const v of votes.docs) {
          for (const id of (v.get('optionIds') ?? []) as string[]) if (id in tallies) tallies[id] += 1;
        }
        await poll.ref.update({ tallies, totalVotes: votes.size, talliesUpdatedAt: new Date() });
      }
    }
  }

  // --- the leaderboard ------------------------------------------------------
  let engagementAt = state.engagementAt;
  if (shouldRecompute(engagementAt, testerActivityAt, nowMs)) {
    const r = await recomputeEngagement(db, {
      now,
      dryRun: dry,
      extraEvents: demoEngagementEvents(plan.people.map((p) => p.uid), plan.days, now),
    });
    sum.engagementRanked = r.ranked;
    log(`leaderboard: ${r.enabled ? `${r.ranked} ranked, ${r.writes} writes, ${r.sourceDocs} source documents` : 'off'}`);
    engagementAt = nowMs;
  }

  if (!dry) {
    await db.doc(ALIVE_STATE_PATH).set({
      engagementAt: engagementAt ?? 0,
      testerActivityAt,
      handled: pruneHandled(handled, nowMs),
      dmReplies,
      liveSessions: live,
      lastRunAt: nowMs,
      ...(lastAnchorAt !== undefined ? { lastAnchorAt } : {}),
      leaseUntil: 0,
    });
  }
  return sum;
}

export { ALIVE_STATE_PATH, MAX_DM_REPLIES, isFakeUid };

async function main() {
  const argv = process.argv.slice(2);
  const admin = demoAdminFromProcess('demo alive', false);
  const i = argv.indexOf('--lookback-minutes');
  const summary = await runAlive(admin, {
    lookbackMinutes: i >= 0 ? Number(argv[i + 1]) : undefined,
    approve: !argv.includes('--no-approve'),
    dryRun: argv.includes('--dry-run'),
  });
  console.log(JSON.stringify(summary));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
