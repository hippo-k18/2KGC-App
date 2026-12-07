/**
 * Resets the Demo Conference project (`kgc-demo-event`). Never the live one.
 *
 *   npm run demo:reset -- --project kgc-demo-event --soft
 *   npm run demo:reset -- --project kgc-demo-event --hard
 *   npm run demo:reset -- --project kgc-demo-event --hard --wipe-accounts
 *
 *   --soft           reseed and roll the dates; testers' accounts, posts,
 *                    replies and messages stay.
 *   --hard           recursively delete EVERY collection, then reseed. Auth
 *                    users stay, so everyone can sign straight back in (their
 *                    profile is recreated by the next sign-in).
 *   --wipe-accounts  with --hard: also delete every Auth user. The seed
 *                    recreates the team's; testers get a new account at their
 *                    next sign-in.
 *
 *   --no-anchor      keep the fixture's local times (08:00 to 20:00 in the
 *                    event's zone) instead of anchoring to now.
 *
 * A reset anchors to now by default (T529): today's 10:00 block, with the
 * two-hour workshop, starts at the top of the current hour, so sessions are
 * live straight after a reset and the Live Activity has something to show.
 * Late in the evening (event time) that pushes the rest of today past
 * midnight; a scheduled nightly reset should pass --no-anchor.
 *
 * Takes the seed's other flags too (--photo-origin). Same guard as the
 * seed: refuses unless the project is exactly kgc-demo-event.
 */
import { pathToFileURL } from 'node:url';

import { assertDemoProjectId } from '@kgc/shared';

import { demoAdminFromProcess, type DemoAdmin } from './guard.js';
import { runSeed, seedOptionsFromArgv } from './seed.js';

export type ResetMode = { kind: 'soft' } | { kind: 'hard'; wipeAccounts: boolean };

export function resetModeFromArgv(argv: readonly string[]): ResetMode {
  const soft = argv.includes('--soft');
  const hard = argv.includes('--hard');
  const wipe = argv.includes('--wipe-accounts');
  if (soft === hard) throw new Error('Say exactly one of --soft or --hard.');
  if (soft && wipe) throw new Error('--wipe-accounts goes with --hard only.');
  return soft ? { kind: 'soft' } : { kind: 'hard', wipeAccounts: wipe };
}

/** The seed options a reset runs with: anchored to now unless --no-anchor. */
export function resetSeedOptions(argv: readonly string[]) {
  return { ...seedOptionsFromArgv(argv), anchorNow: !argv.includes('--no-anchor') };
}

export async function deleteAllCollections(admin: DemoAdmin): Promise<string[]> {
  assertDemoProjectId(admin.app.options.projectId, 'hard reset');
  const cols = await admin.db.listCollections();
  for (const c of cols) await admin.db.recursiveDelete(c);
  return cols.map((c) => c.id);
}

export async function deleteAllUsers(admin: DemoAdmin): Promise<number> {
  assertDemoProjectId(admin.app.options.projectId, 'wipe accounts');
  let total = 0;
  let pageToken: string | undefined;
  do {
    const page = await admin.auth.listUsers(1000, pageToken);
    const uids = page.users.map((u) => u.uid);
    if (uids.length) {
      const r = await admin.auth.deleteUsers(uids);
      total += r.successCount;
      if (r.failureCount) console.warn(`  ${r.failureCount} users could not be deleted`);
    }
    pageToken = page.pageToken;
  } while (pageToken);
  return total;
}

export async function runReset(admin: DemoAdmin, mode: ResetMode, argv: readonly string[] = []) {
  if (mode.kind === 'hard') {
    const gone = await deleteAllCollections(admin);
    console.log(`Hard reset: deleted ${gone.length} collections (${gone.join(', ') || 'none'}).`);
    if (mode.wipeAccounts) console.log(`Deleted ${await deleteAllUsers(admin)} Auth users.`);
  } else {
    console.log('Soft reset: reseeding, testers\' content stays.');
  }
  return runSeed(admin, resetSeedOptions(argv));
}

async function main() {
  const argv = process.argv.slice(2);
  const admin = demoAdminFromProcess('demo reset', true);
  let mode: ResetMode;
  try {
    mode = resetModeFromArgv(argv);
  } catch (err) {
    console.error((err as Error).message);
    process.exit(2);
  }
  await runReset(admin, mode, argv);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
