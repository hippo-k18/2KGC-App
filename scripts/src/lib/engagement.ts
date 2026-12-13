/**
 * Gamification (T555): the server recompute of every attendee's points, the
 * private `engagementScores/{uid}` and the public `engagementBoard/current`.
 *
 * ── Why a full recompute rather than a running total ────────────────────────
 *
 * Every run reads the documents the actions already leave behind (posts,
 * replies, reactions, questions, ballots, chat messages, check-ins, booth
 * leads, passport stamps, direct messages, saved contacts and accepted
 * connections) and works the scores out from
 * nothing with the pure `computeScores()` in `@kgc/shared`. Nothing is added
 * to a stored total, so:
 *   - a run is idempotent: run it twice, the second writes nothing;
 *   - an organizer who changes a value or a cap sees the whole board follow;
 *   - a post hidden by a moderator takes its points back on the next run;
 *   - "Reset scores" is one field (`resetAtMs`) and needs no sweep;
 *   - a missed or failed run loses nothing; the next one catches up.
 * An incremental counter would need a trigger per source collection (Cloud
 * Functions are not deployed) and would drift on every hide, edit and delete.
 *
 * ── Cost ────────────────────────────────────────────────────────────────────
 *
 * Off: two reads (`settings/gamification` and the board, so the board says
 * "off" once) and no writes after the first.
 *
 * On: one read per source document, roughly users + posts + replies +
 * reactions + questions + votes + chat + check-ins + leads + passport stamps +
 * DMs + saved contacts + connections, plus one per person with points (their directory entry and their
 * current score document). Every query is an unfiltered collection or
 * collection-group read with a `select()` projection, so it needs no index and
 * moves little data. For 1,000 attendees in a busy event that is perhaps 20k to
 * 40k reads a run, so the timer should run every 10 to 15 minutes while the
 * event is on (about 100 runs a day, a few million reads, a dollar or two),
 * not every minute. Writes are only for score documents whose content changed
 * (compared without `updatedAt`), in batches of at most 400.
 *
 * ── Choices ─────────────────────────────────────────────────────────────────
 *
 * - People with no points have no score document: a document for someone who
 *   drops to 0 (a reset, a hidden post) is deleted, not zeroed. The app reads
 *   a missing document as 0 points and no rank. That keeps the collection the
 *   size of the active crowd, and a reset clears it in one run.
 * - Only people with a `users/{uid}` document are scored, so a deleted account
 *   leaves nothing behind.
 * - Rank is among everyone not excluded (opted-out and directory-hidden people
 *   included, so they still see "You: #N"). Excluded staff and speakers get
 *   `rank: null`. The board lists the top `ENGAGEMENT_BOARD_SIZE` listed
 *   people with their overall rank, so a gap in the numbers can appear where
 *   someone opted out.
 * - Questions count unless an organizer hid them (pending, approved and
 *   answered all count). Posts, replies, DMs and chat messages count while
 *   visible; a reply or reaction on a hidden post does not count.
 * - `profileComplete` is dated by the profile's `updatedAt`, so after a reset
 *   it counts again only once the person saves their profile again.
 * - Sources are not filtered by `eventId`: one project holds one event today.
 *   `eventId` is stamped on what this writes.
 *
 * firebase-admin sentinels are never built here (AGENTS.md gotcha 8): the
 * dashboard calls this with its own store, so `updatedAt` is a native `Date`.
 */
import type { DocumentReference, DocumentSnapshot, Firestore } from 'firebase-admin/firestore';
import {
  COLLECTIONS,
  ENGAGEMENT_BOARD_DOC,
  ENGAGEMENT_BOARD_SIZE,
  EVENT_ID,
  SUBCOLLECTIONS,
  TIME_ZONE,
  computeScores,
  dayIn,
  isProfileComplete,
  parseGamification,
  rankScores,
  scoringWindowStart,
  type EngagementBoardDoc,
  type EngagementBoardEntry,
  type EngagementEvent,
  type EngagementScoreDoc,
} from '@kgc/shared';

import { normaliseEmail, registrationId as registrationIdFor } from './ids.js';

/** `settings/{GAMIFICATION_SETTINGS_KEY}`, with the organizer's choices under `values`. */
export const GAMIFICATION_SETTINGS_KEY = 'gamification';

/** Roles that count as staff for `excludeStaff`, besides anyone on `teamMembers`. */
export const STAFF_ROLES: readonly string[] = ['organizer', 'checkin'];

export interface RecomputeOptions {
  now?: Date;
  /** Work everything out and count the writes, but write nothing. */
  dryRun?: boolean;
  eventId?: string;
  /** The zone a "day" is counted in for daily caps. Default the event's. */
  timeZone?: string;
  /**
   * Actions no source document holds, counted like any other (caps,
   * `resetAtMs`). The Demo Conference passes its sample people's activity
   * here (`scripts/demo/engagement.ts`). Events later than `now` are ignored.
   */
  extraEvents?: readonly EngagementEvent[];
}

export interface RecomputeResult {
  enabled: boolean;
  /** People with points. */
  people: number;
  /** People with a rank (not excluded). */
  ranked: number;
  /** People who may appear on the public board. */
  listed: number;
  /** Source documents read. */
  sourceDocs: number;
  /** Documents written or deleted (or that would be, on a dry run). */
  writes: number;
}

/** A document as the extraction reads it: its path and its fields. */
export interface SourceDoc {
  path: string;
  data: Record<string, unknown>;
}

/** Epoch ms of a Firestore Timestamp, a Date or a number. */
export function toMs(v: unknown): number | undefined {
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.getTime() : undefined;
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (v && typeof (v as { toMillis?: unknown }).toMillis === 'function') return (v as { toMillis(): number }).toMillis();
  return undefined;
}

/**
 * The time of an action, from a source document. A Timestamp or a Date only:
 * the rules stamp every client-written source with `request.time` (T564), so
 * a plain number can only be a client's own figure and is not trusted.
 */
export function stampMs(v: unknown): number | undefined {
  return typeof v === 'number' ? undefined : toMs(v);
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const shown = (status: unknown) => status === undefined || status === 'visible';

/**
 * The actions in a set of documents, recognised by path. Pure, so the demo
 * plan's writes and a live read give the same events, and so it can be tested
 * offline. Paths it does not know are ignored, which is what makes the
 * collection-group reads safe: a `messages` or `questions` subcollection
 * somewhere else in the project is skipped, not miscounted.
 *
 * `regToUid` resolves a check-in's or an exhibitor lead's registration id to
 * the person. `sinceMs` is where the scoring window opens: the first post
 * counted for `firstPost` is the first one at or after it. `opensAtMs` is
 * when gamification was first switched on: a profile completed before then
 * counts as completed then (it is a state, not an act). A reset is not
 * moved over, so a reset still clears it.
 */
export function eventsFromDocs(
  docs: readonly SourceDoc[],
  opts: { regToUid?: ReadonlyMap<string, string>; sinceMs?: number; opensAtMs?: number } = {},
): EngagementEvent[] {
  const toMs = stampMs;
  const opens = opts.opensAtMs ?? 0;
  const regToUid = opts.regToUid ?? new Map<string, string>();
  const since = opts.sinceMs ?? 0;
  const postShown = new Map<string, boolean>();
  const replyShown = new Map<string, boolean>();
  for (const d of docs) {
    const s = d.path.split('/');
    if (s[0] !== COLLECTIONS.communityPosts) continue;
    if (s.length === 2) postShown.set(s[1], shown(d.data.status));
    else if (s.length === 4 && s[2] === SUBCOLLECTIONS.replies) replyShown.set(`${s[1]}/${s[3]}`, shown(d.data.status));
  }

  const out: EngagementEvent[] = [];
  const add = (uid: string | undefined, action: EngagementEvent['action'], atMs: number | undefined) => {
    if (uid && atMs !== undefined) out.push({ uid, action, atMs });
  };
  const firstPost = new Map<string, number>();
  // One booth visit per person per booth, and one contact per pair, whichever
  // way it was recorded (T563, T566): a badge scanned by the stand's staff, a
  // request for information and a passport stamp at the same booth are one
  // visit; a saved contact and an accepted QR connection to the same person
  // are one contact.
  const seen = new Set<string>();
  const addOnce = (key: string, uid: string | undefined, action: EngagementEvent['action'], atMs: number | undefined) => {
    if (!uid || atMs === undefined) return;
    const k = `${action}|${uid}|${key}`;
    if (seen.has(k)) return;
    seen.add(k);
    add(uid, action, atMs);
  };

  for (const { path, data } of docs) {
    const s = path.split('/');
    const n = s.length;
    const top = s[0];
    if (top === COLLECTIONS.users && n === 2) {
      if (isProfileComplete(data as Parameters<typeof isProfileComplete>[0])) {
        add(s[1], 'profileComplete', Math.max(opens, toMs(data.updatedAt) ?? toMs(data.createdAt) ?? 0));
      }
    } else if (top === COLLECTIONS.users && n === 4 && s[2] === SUBCOLLECTIONS.savedContacts) {
      if (s[3] !== s[1]) addOnce(s[3], s[1], 'connection', toMs(data.savedAt) ?? toMs(data.createdAt));
    } else if (top === COLLECTIONS.connections && n === 2) {
      // A QR contact exchange (T563) counts for both people once accepted.
      // `acceptedAt` is the server's clock (the rules check it).
      const pair = Array.isArray(data.users) ? data.users : [];
      if (data.status !== 'accepted' || pair.length !== 2) continue;
      const [a, b] = [str(pair[0]), str(pair[1])];
      if (!a || !b || a === b) continue;
      const at = toMs(data.acceptedAt);
      addOnce(b, a, 'connection', at);
      addOnce(a, b, 'connection', at);
    } else if (top === COLLECTIONS.passportStamps && n === 2) {
      // A booth code scanned in the app (T566). Stamps carried over from the
      // phone (`source: 'device'`) do not count, as in the passport contest.
      if (data.source === 'scan') addOnce(str(data.boothId) ?? '', str(data.uid), 'boothStamp', toMs(data.createdAt));
    } else if (top === COLLECTIONS.communityPosts) {
      if (n === 2) {
        if (!postShown.get(s[1])) continue;
        const uid = str(data.authorId);
        const at = toMs(data.createdAt);
        add(uid, 'post', at);
        if (uid && at !== undefined && at >= since && at < (firstPost.get(uid) ?? Infinity)) firstPost.set(uid, at);
      } else if (n === 4 && s[2] === SUBCOLLECTIONS.replies) {
        if (postShown.get(s[1]) && replyShown.get(`${s[1]}/${s[3]}`)) add(str(data.authorId), 'reply', toMs(data.createdAt));
      } else if ((n === 4 || n === 6) && s[n - 2] === SUBCOLLECTIONS.reactions) {
        if (!postShown.get(s[1])) continue;
        if (n === 6 && (s[2] !== SUBCOLLECTIONS.replies || !replyShown.get(`${s[1]}/${s[3]}`))) continue;
        // `{uid}__{key}`, or the bare uid on documents from before T498.
        add(str(data.uid) ?? s[n - 1].split('__')[0], 'reaction', toMs(data.createdAt));
      }
    } else if (top === COLLECTIONS.sessions) {
      if (n === 4 && s[2] === SUBCOLLECTIONS.questions) {
        if (data.state !== 'hidden') add(str(data.authorId), 'question', toMs(data.createdAt));
      } else if (n === 6 && s[2] === SUBCOLLECTIONS.polls && s[4] === SUBCOLLECTIONS.votes) {
        add(str(data.uid) ?? s[5], 'pollVote', toMs(data.createdAt) ?? toMs(data.updatedAt));
      } else if (n === 4 && s[2] === SUBCOLLECTIONS.chat) {
        if (data.hidden !== true) add(str(data.authorId), 'chatMessage', toMs(data.createdAt));
      }
    } else if (top === COLLECTIONS.checkInLists && n === 4 && s[2] === SUBCOLLECTIONS.checkIns) {
      // The Main Door copy of a Day list check-in is the same arrival.
      if (data.mirroredFrom) continue;
      add(regToUid.get(str(data.registrationId) ?? s[3]), 'checkIn', toMs(data.checkedInAt));
    } else if (top === COLLECTIONS.sponsors && n === 4 && s[2] === SUBCOLLECTIONS.leads) {
      if (data.source === 'app-scan') {
        // Booth staff scanned this person's badge in the app (T563): keyed by
        // registration, written by the website with the server's clock.
        addOnce(s[1], regToUid.get(str(data.registrationId) ?? s[3]), 'boothStamp', toMs(data.scannedAt));
      } else {
        addOnce(s[1], str(data.uid) ?? s[3], 'boothStamp', toMs(data.createdAt));
      }
    } else if (top === COLLECTIONS.exhibitors && n === 4 && s[2] === SUBCOLLECTIONS.leads) {
      addOnce(s[1], regToUid.get(str(data.registrationId) ?? s[3]), 'boothStamp', toMs(data.scannedAt) ?? toMs(data.createdAt));
    } else if (top === COLLECTIONS.threads && n === 4 && s[2] === SUBCOLLECTIONS.messages) {
      if (data.hidden !== true) add(str(data.senderId), 'message', toMs(data.sentAt));
    }
  }
  for (const [uid, at] of firstPost) out.push({ uid, action: 'firstPost', atMs: at });
  return out;
}

/** Registration ids to uids, from the users' own pointer and the id their address derives. */
export function regToUidFromUsers(users: readonly SourceDoc[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const { path, data } of users) {
    const uid = path.split('/')[1];
    const email = str(data.email);
    if (email) map.set(registrationIdFor(email), uid);
    const reg = str(data.registrationId);
    if (reg) map.set(reg, uid);
  }
  return map;
}

/** JSON with sorted keys and no undefined, for "did this change". */
export function canonical(v: unknown): string {
  const norm = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(norm);
    if (x && typeof x === 'object') {
      if (typeof (x as { toMillis?: unknown }).toMillis === 'function') return (x as { toMillis(): number }).toMillis();
      if (x instanceof Date) return x.getTime();
      const o: Record<string, unknown> = {};
      for (const k of Object.keys(x).sort()) {
        const val = (x as Record<string, unknown>)[k];
        if (val !== undefined) o[k] = norm(val);
      }
      return o;
    }
    return x;
  };
  return JSON.stringify(norm(v));
}

const sameAs = (stored: Record<string, unknown> | undefined, next: Record<string, unknown>) => {
  if (!stored) return false;
  const { updatedAt: _a, ...rest } = stored;
  return canonical(rest) === canonical(next);
};

/** Drops undefined keys: the caller's store may not ignore them. */
function clean<T extends Record<string, unknown>>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

const USER_FIELDS = [
  'email', 'name', 'title', 'company', 'photoURL', 'bio', 'interests', 'roles',
  'visibleInDirectory', 'leaderboardOptOut', 'registrationId', 'createdAt', 'updatedAt',
];

export async function recomputeEngagement(db: Firestore, opts: RecomputeOptions = {}): Promise<RecomputeResult> {
  const now = opts.now ?? new Date();
  const nowMs = now.getTime();
  const dry = Boolean(opts.dryRun);
  const eventId = opts.eventId ?? EVENT_ID;
  const timeZone = opts.timeZone ?? TIME_ZONE;

  const settingsRef = db.collection(COLLECTIONS.settings).doc(GAMIFICATION_SETTINGS_KEY);
  const boardRef = db.collection(COLLECTIONS.engagementBoard).doc(ENGAGEMENT_BOARD_DOC);
  const [settingsSnap, boardSnap] = await db.getAll(settingsRef, boardRef);
  const settings = parseGamification(settingsSnap.get('values'));

  if (!settings.enabled) {
    const board: Omit<EngagementBoardDoc, 'updatedAt'> = { eventId, enabled: false, entries: [], rankedCount: 0, prizes: settings.prizes };
    const changed = !sameAs(boardSnap.data(), board);
    if (changed && !dry) await boardRef.set({ ...board, updatedAt: now });
    return { enabled: false, people: 0, ranked: 0, listed: 0, sourceDocs: 0, writes: changed ? 1 : 0 };
  }

  // --- read every source -----------------------------------------------------
  const asDocs = (snap: { docs: { ref: { path: string }; data(): Record<string, unknown> }[] }): SourceDoc[] =>
    snap.docs.map((d) => ({ path: d.ref.path, data: d.data() }));
  const [users, posts, replies, reactions, questions, votes, chat, checkIns, leads, messages, saved, stamps, connections, team, existing] =
    await Promise.all([
      db.collection(COLLECTIONS.users).select(...USER_FIELDS).get(),
      db.collection(COLLECTIONS.communityPosts).select('authorId', 'status', 'createdAt').get(),
      db.collectionGroup(SUBCOLLECTIONS.replies).select('authorId', 'status', 'createdAt').get(),
      db.collectionGroup(SUBCOLLECTIONS.reactions).select('uid', 'createdAt').get(),
      db.collectionGroup(SUBCOLLECTIONS.questions).select('authorId', 'state', 'createdAt').get(),
      db.collectionGroup(SUBCOLLECTIONS.votes).select('uid', 'createdAt', 'updatedAt').get(),
      db.collectionGroup(SUBCOLLECTIONS.chat).select('authorId', 'hidden', 'createdAt').get(),
      db.collectionGroup(SUBCOLLECTIONS.checkIns).select('registrationId', 'checkedInAt', 'mirroredFrom').get(),
      db.collectionGroup(SUBCOLLECTIONS.leads).select('uid', 'registrationId', 'source', 'createdAt', 'scannedAt').get(),
      db.collectionGroup(SUBCOLLECTIONS.messages).select('senderId', 'hidden', 'sentAt').get(),
      db.collectionGroup(SUBCOLLECTIONS.savedContacts).select('savedAt', 'createdAt').get(),
      db.collection(COLLECTIONS.passportStamps).select('uid', 'boothId', 'source', 'createdAt').get(),
      db.collection(COLLECTIONS.connections).select('users', 'status', 'acceptedAt').get(),
      db.collection(COLLECTIONS.teamMembers).select('email').get(),
      db.collection(COLLECTIONS.engagementScores).get(),
    ]);
  const userDocs = asDocs(users);
  const sources = [posts, replies, reactions, questions, votes, chat, checkIns, leads, messages, saved, stamps, connections].flatMap(asDocs);
  let sourceDocs = userDocs.length + sources.length + team.size;

  // Check-ins and exhibitor leads name a registration. Most resolve through
  // the users' own pointers; the rest are looked up once each.
  const regToUid = regToUidFromUsers(userDocs);
  const unresolved = new Set<string>();
  for (const { path, data } of sources) {
    const s = path.split('/');
    const viaReg =
      ((s[0] === COLLECTIONS.checkInLists || s[0] === COLLECTIONS.exhibitors) && s.length === 4) ||
      (s[0] === COLLECTIONS.sponsors && s.length === 4 && data.source === 'app-scan');
    if (!viaReg) continue;
    const reg = str(data.registrationId) ?? s[3];
    if (!regToUid.has(reg)) unresolved.add(reg);
  }
  if (unresolved.size) {
    const regs = await getAllChunked(db, [...unresolved].map((id) => db.collection(COLLECTIONS.registrations).doc(id)), ['claimedByUid']);
    sourceDocs += regs.length;
    for (const r of regs) {
      const uid = r.exists ? str(r.get('claimedByUid')) : undefined;
      if (uid) regToUid.set(r.id, uid);
    }
  }

  const userById = new Map(userDocs.map((d) => [d.path.split('/')[1], d.data]));
  const extra = (opts.extraEvents ?? []).filter((e) => e.atMs <= nowMs);
  const events = [...eventsFromDocs([...userDocs, ...sources], {
    regToUid,
    sinceMs: scoringWindowStart(settings),
    opensAtMs: settings.startsAtMs,
  }), ...extra].filter(
    (e) => userById.has(e.uid),
  );
  const scores = [...computeScores(events, settings, timeZone, nowMs).values()].filter((s) => s.points > 0);

  // --- who is ranked, who is listed ------------------------------------------
  const staffEmails = new Set(team.docs.map((d) => str(d.get('email'))).filter(Boolean).map((e) => normaliseEmail(e!)));
  const excludedFor = (uid: string): 'staff' | 'speaker' | undefined => {
    const u = userById.get(uid) ?? {};
    const roles = Array.isArray(u.roles) ? (u.roles as unknown[]) : [];
    const email = str(u.email);
    if (settings.excludeStaff && (roles.some((r) => STAFF_ROLES.includes(String(r))) || (email && staffEmails.has(normaliseEmail(email))))) {
      return 'staff';
    }
    if (settings.excludeSpeakers && roles.includes('speaker')) return 'speaker';
    return undefined;
  };
  const excluded = new Map<string, 'staff' | 'speaker'>();
  for (const s of scores) {
    const why = excludedFor(s.uid);
    if (why) excluded.set(s.uid, why);
  }
  const ranked = rankScores(scores.filter((s) => !excluded.has(s.uid)));
  const rankOf = new Map(ranked.map((r) => [r.uid, r.rank]));

  // Directory entries for the people who could be listed: the board's names,
  // and "hidden" for anyone who has none.
  const candidates = ranked.filter((r) => {
    const u = userById.get(r.uid) ?? {};
    return u.leaderboardOptOut !== true && u.visibleInDirectory !== false;
  });
  const dirSnaps = await getAllChunked(
    db,
    candidates.map((r) => db.collection(COLLECTIONS.directory).doc(r.uid)),
    ['name', 'title', 'company', 'photoURL'],
  );
  const directory = new Map(dirSnaps.filter((d) => d.exists).map((d) => [d.id, d.data() ?? {}]));

  const unlistedFor = (uid: string): EngagementScoreDoc['unlistedReason'] => {
    const why = excluded.get(uid);
    if (why) return why;
    const u = userById.get(uid) ?? {};
    if (u.leaderboardOptOut === true) return 'optedOut';
    if (u.visibleInDirectory === false || !directory.has(uid)) return 'hidden';
    return undefined;
  };

  // --- score documents ---------------------------------------------------------
  const day = dayIn(nowMs, timeZone);
  const existingById = new Map(existing.docs.map((d) => [d.id, d.data()]));
  const ops: { ref: DocumentReference; data: Record<string, unknown> | null }[] = [];
  let listed = 0;
  for (const s of scores) {
    const reason = unlistedFor(s.uid);
    if (!reason) listed += 1;
    const doc = clean({
      eventId,
      uid: s.uid,
      points: s.points,
      rank: rankOf.get(s.uid) ?? null,
      rankedCount: ranked.length,
      breakdown: s.breakdown,
      today: s.today,
      day,
      listed: !reason,
      unlistedReason: reason,
    });
    if (!sameAs(existingById.get(s.uid), doc)) {
      ops.push({ ref: db.collection(COLLECTIONS.engagementScores).doc(s.uid), data: { ...doc, updatedAt: now } });
    }
  }
  const scored = new Set(scores.map((s) => s.uid));
  for (const d of existing.docs) if (!scored.has(d.id)) ops.push({ ref: d.ref, data: null });

  // --- the board ---------------------------------------------------------------
  const entries: EngagementBoardEntry[] = ranked
    .filter((r) => !unlistedFor(r.uid))
    .slice(0, ENGAGEMENT_BOARD_SIZE)
    .map((r) => {
      const d = directory.get(r.uid) ?? {};
      const u = userById.get(r.uid) ?? {};
      return clean({
        uid: r.uid,
        rank: r.rank,
        points: r.points,
        name: str(d.name)?.trim() || str(u.name)?.trim() || 'Attendee',
        title: str(d.title),
        company: str(d.company),
        photoURL: str(d.photoURL),
      });
    });
  const board: Omit<EngagementBoardDoc, 'updatedAt'> = { eventId, enabled: true, entries, rankedCount: ranked.length, prizes: settings.prizes };
  if (!sameAs(boardSnap.data(), board)) ops.push({ ref: boardRef, data: { ...board, updatedAt: now } });

  if (!dry) {
    for (let i = 0; i < ops.length; i += 400) {
      const batch = db.batch();
      for (const op of ops.slice(i, i + 400)) {
        if (op.data) batch.set(op.ref, op.data);
        else batch.delete(op.ref);
      }
      await batch.commit();
    }
  }
  return { enabled: true, people: scores.length, ranked: ranked.length, listed, sourceDocs, writes: ops.length };
}

async function getAllChunked(db: Firestore, refs: DocumentReference[], fieldMask: string[]): Promise<DocumentSnapshot[]> {
  const out: DocumentSnapshot[] = [];
  for (let i = 0; i < refs.length; i += 300) {
    const chunk = refs.slice(i, i + 300);
    if (chunk.length) out.push(...(await db.getAll(...chunk, { fieldMask })));
  }
  return out;
}
