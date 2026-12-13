/**
 * Seeds the Demo Conference project (`kgc-demo-event`). Never the live one.
 *
 *   npm run demo:seed -- --project kgc-demo-event [--photo-origin URL] [--anchor-now]
 *
 * Emulator: also set FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST.
 * Real demo project: DEMO_GOOGLE_APPLICATION_CREDENTIALS=<key for kgc-demo-event>.
 *
 * Idempotent: fixed ids, content documents overwritten, team profiles merged.
 * Dates roll to this week on every run (see `dates.ts`). Sends no email.
 */
import { pathToFileURL } from 'node:url';

import { COLLECTIONS, DEMO_PROJECT_ID, EVENT_ID, SETTINGS_KEYS, SUBCOLLECTIONS, assertDemoProjectId } from '@kgc/shared';
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';

import { recomputeEngagement } from '../src/lib/engagement.js';
import { DEMO_CHAT_ID_PREFIX } from './chat.js';
import { ALIVE_STATE_PATH } from './alive-core.js';
import { demoEngagementEvents } from './engagement.js';
import { demoAdminFromProcess, type DemoAdmin } from './guard.js';
import { DEFAULT_PHOTO_ORIGIN, buildDemoPlan, countByCollection, type DemoPlan } from './plan.js';
import type { DemoWrite } from './rekey.js';
import type { TeamMember } from './team.js';
import { staleWatchPaths } from './watch.js';

export interface SeedOptions {
  now?: Date;
  photoOrigin?: string;
  anchorNow?: boolean;
  quiet?: boolean;
}

export function seedOptionsFromArgv(argv: readonly string[]): SeedOptions {
  const flag = (name: string) => {
    const i = argv.indexOf(name);
    if (i >= 0) return argv[i + 1];
    const eq = argv.find((a) => a.startsWith(`${name}=`));
    return eq?.slice(name.length + 1);
  };
  const photoOrigin = flag('--photo-origin');
  if (photoOrigin !== undefined && !/^https?:\/\/[^/]+$/.test(photoOrigin)) {
    throw new Error(`--photo-origin must be an origin like https://www.knowledgegraph.tech (no path), got ${photoOrigin}`);
  }
  return { photoOrigin, anchorNow: argv.includes('--anchor-now') };
}

/**
 * The team's Auth users: created with the uid the real sign-in derives, email
 * verified, no password, and the claims every demo account gets. An existing
 * account keeps its other claims; roles from `team.ts` are added, never
 * removed.
 */
async function ensureTeamAccount(auth: Auth, member: TeamMember, uid: string): Promise<'created' | 'updated'> {
  let created = false;
  const existing = await auth.getUser(uid).catch((err: { code?: string }) => {
    if (err.code === 'auth/user-not-found') return null;
    throw err;
  });
  if (!existing) {
    await auth.createUser({ uid, email: member.email, emailVerified: true, displayName: member.name });
    created = true;
  } else if (!existing.emailVerified || existing.email !== member.email) {
    await auth.updateUser(uid, { email: member.email, emailVerified: true });
  }
  const claims = (existing?.customClaims ?? {}) as Record<string, unknown>;
  const had = Array.isArray(claims.roles) ? (claims.roles as string[]) : [];
  const roles = [...new Set([...had, ...member.roles])];
  await auth.setCustomUserClaims(uid, { ...claims, registered: true, roles, eventId: EVENT_ID });
  return created ? 'created' : 'updated';
}

async function commitWrites(db: Firestore, writes: readonly DemoWrite[]) {
  for (let i = 0; i < writes.length; i += 400) {
    const batch = db.batch();
    for (const w of writes.slice(i, i + 400)) {
      if (w.merge) batch.set(db.doc(w.path), w.data, { merge: true });
      else batch.set(db.doc(w.path), w.data);
    }
    await batch.commit();
  }
}

/**
 * Watch links live on today's talks and earlier days' recordings: drop the
 * ones a run did not write, so a talk whose flags were just cleared keeps no
 * orphan link.
 */
/** Deletes by path; a path with no document is a no-op. */
async function deletePaths(db: Firestore, paths: readonly string[]) {
  for (let i = 0; i < paths.length; i += 400) {
    const batch = db.batch();
    for (const path of paths.slice(i, i + 400)) batch.delete(db.doc(path));
    await batch.commit();
  }
}

async function deleteStaleWatch(db: Firestore, writes: readonly DemoWrite[]) {
  const sessionIds = writes
    .map((w) => w.path.split('/'))
    .filter((segs) => segs.length === 2 && segs[0] === COLLECTIONS.sessions)
    .map((segs) => segs[1]);
  const stale = staleWatchPaths(sessionIds, writes);
  for (let i = 0; i < stale.length; i += 400) {
    const batch = db.batch();
    for (const path of stale.slice(i, i + 400)) batch.delete(db.doc(path));
    await batch.commit();
  }
}

/**
 * The part of a plan that sets the clock (T550): every session, its watch
 * documents, the Zoom join and the event dates. Nothing else: no people,
 * posts, Q&A, polls or messages, so testers' content and counts are untouched.
 */
export function sessionClockWrites(writes: readonly DemoWrite[]): DemoWrite[] {
  return writes.filter((w) => {
    const segs = w.path.split('/');
    if (segs[0] === COLLECTIONS.sessions) {
      // The sample chat (T564) is timed against its session, so it moves too.
      return segs.length === 2 || segs[2] === SUBCOLLECTIONS.watch || (segs[2] === SUBCOLLECTIONS.chat && segs[3]?.startsWith(DEMO_CHAT_ID_PREFIX));
    }
    if (segs[0] === COLLECTIONS.sessionZoom) return true;
    return w.path === `${COLLECTIONS.settings}/${SETTINGS_KEYS.event}`;
  });
}

/**
 * Re-anchors the programme to now without reseeding anything else (T550):
 * today's 10:00 block starts at the top of the current hour, so a talk is live
 * and more are coming up. `alive.ts` calls it when nothing is on or due soon,
 * which is what keeps the demo live at any hour. About 120 writes, plus the
 * sample chat lines already due (T564): about 260 more, a few times a day.
 */
export async function runReanchor(admin: DemoAdmin, now: Date): Promise<DemoPlan> {
  assertDemoProjectId(admin.app.options.projectId, 're-anchor');
  const plan = buildDemoPlan({ now, photoOrigin: DEFAULT_PHOTO_ORIGIN, anchorNow: true });
  // The sample chat moves with its talks (T564): the lines now due are
  // rewritten at their new times (in `sessionClockWrites`), and the ones the
  // move put back in the future are deleted until `alive.ts` writes them.
  const writes = sessionClockWrites(plan.writes);
  await commitWrites(admin.db, writes);
  await deleteStaleWatch(admin.db, writes);
  await deletePaths(admin.db, plan.chat.notYet);
  return plan;
}

export async function runSeed(admin: DemoAdmin, opts: SeedOptions = {}): Promise<DemoPlan> {
  assertDemoProjectId(admin.app.options.projectId, 'seed');
  const plan = buildDemoPlan({
    now: opts.now ?? new Date(),
    photoOrigin: opts.photoOrigin ?? DEFAULT_PHOTO_ORIGIN,
    anchorNow: opts.anchorNow,
  });

  for (const { member, uid } of plan.team) {
    const r = await ensureTeamAccount(admin.auth, member, uid);
    if (!opts.quiet) console.log(`  team ${r.padEnd(7)} ${member.name.padEnd(24)} ${uid}`);
  }

  await commitWrites(admin.db, plan.writes);
  await deleteStaleWatch(admin.db, plan.writes);
  await deletePaths(admin.db, plan.chat.notYet);
  // Dates may have moved: make the alive runner re-read today's sessions.
  await admin.db.doc(ALIVE_STATE_PATH).set({ liveSessions: null }, { merge: true });

  // The leaderboard (T555), full straight away rather than at the alive
  // runner's next recompute: the real recompute over what was just written,
  // plus the sample people's made-up day (engagement.ts).
  const now = opts.now ?? new Date();
  const engagement = await recomputeEngagement(admin.db, {
    now,
    extraEvents: demoEngagementEvents(plan.people.map((p) => p.uid), plan.days, now),
  });
  await admin.db.doc(ALIVE_STATE_PATH).set({ engagementAt: now.getTime() }, { merge: true });

  if (!opts.quiet) {
    console.log(`Seeded ${plan.writes.length} documents. Days ${plan.days.join(', ')} (today ${plan.days[2]}).`);
    if (plan.shiftHours) console.log(`--anchor-now: today's sessions shifted by ${plan.shiftHours} h.`);
    const ids = (l: string[]) => l.join(', ') || 'none';
    console.log(`Watch: ${plan.watch.sessions.length} talks with links. Live ${ids(plan.watch.live)}; ended (recording up) ${ids(plan.watch.ended)}; scheduled ${ids(plan.watch.scheduled)}.`);
    console.table(countByCollection(plan.writes));
    console.log(`Leaderboard: ${engagement.ranked} people ranked, ${engagement.writes} score documents written.`);
  }
  return plan;
}

async function main() {
  const admin = demoAdminFromProcess('demo seed', true);
  await runSeed(admin, seedOptionsFromArgv(process.argv.slice(2)));
  console.log(`Done. Project ${DEMO_PROJECT_ID}.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
