import { readFileSync } from 'node:fs';

import { DEMO_PROJECT_ID, LIVE_PROJECT_ID, assertDemoProjectId } from '@kgc/shared';
import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

/**
 * The one gate every Demo Conference script passes before it touches anything.
 *
 * The demo scripts write, overwrite and delete whole collections, so the
 * project they point at is never a default. `scripts/src/lib/firestore.ts`
 * falls back to the LIVE project when `GCLOUD_PROJECT` is unset; nothing here
 * imports it, and nothing here falls back to anything:
 *
 *   - the project comes from `--project <id>` or `GCLOUD_PROJECT`, and must be
 *     exactly `kgc-demo-event`. The live id is refused by name, unset is
 *     refused, any other id is refused, and two sources that disagree are
 *     refused;
 *   - with `FIRESTORE_EMULATOR_HOST` set, the emulator is used, and a script
 *     that also uses Auth needs `FIREBASE_AUTH_EMULATOR_HOST` too (otherwise the
 *     Auth half would reach the real project);
 *   - without it, a service-account key must be named by
 *     `DEMO_GOOGLE_APPLICATION_CREDENTIALS` (never the shared
 *     `GOOGLE_APPLICATION_CREDENTIALS`, which on this Mac points at live), and
 *     the key's own `project_id` must be the demo id too.
 *
 * The Admin app is a NAMED app, so it can never be confused with a default app
 * some other import initialised.
 */

export const DEMO_APP_NAME = 'kgc-demo-event-scripts';

export interface DemoTarget {
  projectId: typeof DEMO_PROJECT_ID;
  /** Set when running against the local emulator. */
  emulator?: { firestore: string; auth?: string };
  /** The service-account key, when running against the real demo project. */
  credentialsPath?: string;
}

export interface ResolveOptions {
  /** Name of the script, for the refusal message. */
  what: string;
  /** The script uses Firebase Auth (seed, reset, organizer). */
  needsAuth: boolean;
  /** Injected in tests. */
  readFile?: (path: string) => string;
}

/** `--project x` or `--project=x`, if given. */
export function projectFlag(argv: readonly string[]): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--project') return argv[i + 1] ?? '';
    if (a.startsWith('--project=')) return a.slice('--project='.length);
  }
  return undefined;
}

export function resolveDemoTarget(
  argv: readonly string[],
  env: Record<string, string | undefined>,
  opts: ResolveOptions,
): DemoTarget {
  const fromFlag = projectFlag(argv);
  const fromEnv = env.GCLOUD_PROJECT;
  const candidates = [fromFlag, fromEnv, env.GOOGLE_CLOUD_PROJECT].filter(
    (v): v is string => v !== undefined && v !== '',
  );

  // The live id anywhere is refused first and by name, even if another source
  // says demo: a half-configured shell is exactly the one to stop.
  if (candidates.includes(LIVE_PROJECT_ID)) assertDemoProjectId(LIVE_PROJECT_ID, opts.what);
  const distinct = [...new Set(candidates)];
  if (distinct.length > 1) {
    throw new Error(
      `Refusing ${opts.what}: the project is ambiguous (${distinct.join(' vs ')}). ` +
        `Set --project ${DEMO_PROJECT_ID} or GCLOUD_PROJECT=${DEMO_PROJECT_ID}, and nothing else.`,
    );
  }
  if (distinct.length === 0) {
    throw new Error(
      `Refusing ${opts.what}: no project given. There is no default. ` +
        `Pass --project ${DEMO_PROJECT_ID} or set GCLOUD_PROJECT=${DEMO_PROJECT_ID}.`,
    );
  }
  const projectId = assertDemoProjectId(distinct[0], opts.what) as typeof DEMO_PROJECT_ID;

  const firestoreHost = env.FIRESTORE_EMULATOR_HOST;
  const authHost = env.FIREBASE_AUTH_EMULATOR_HOST;
  if (firestoreHost) {
    if (opts.needsAuth && !authHost) {
      throw new Error(
        `Refusing ${opts.what}: FIRESTORE_EMULATOR_HOST is set but FIREBASE_AUTH_EMULATOR_HOST is not, ` +
          'so Firestore would be the emulator and Auth the real project. Set both, or neither.',
      );
    }
    return { projectId, emulator: { firestore: firestoreHost, ...(authHost ? { auth: authHost } : {}) } };
  }
  if (authHost) {
    throw new Error(
      `Refusing ${opts.what}: FIREBASE_AUTH_EMULATOR_HOST is set but FIRESTORE_EMULATOR_HOST is not. Set both, or neither.`,
    );
  }

  const keyPath = env.DEMO_GOOGLE_APPLICATION_CREDENTIALS;
  if (!keyPath) {
    throw new Error(
      `Refusing ${opts.what} against the real ${DEMO_PROJECT_ID} project without credentials.\n` +
        `  For the emulator:   FIRESTORE_EMULATOR_HOST=127.0.0.1:8532 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9532\n` +
        `  For the real demo:  DEMO_GOOGLE_APPLICATION_CREDENTIALS=/path/to/kgc-demo-event-key.json\n` +
        '(GOOGLE_APPLICATION_CREDENTIALS is deliberately ignored.)',
    );
  }
  const read = opts.readFile ?? ((p: string) => readFileSync(p, 'utf8'));
  let keyProject: unknown;
  try {
    keyProject = (JSON.parse(read(keyPath)) as { project_id?: unknown }).project_id;
  } catch (err) {
    throw new Error(`Refusing ${opts.what}: cannot read the key at ${keyPath}: ${(err as Error).message}`);
  }
  assertDemoProjectId(keyProject, `${opts.what} (the key's project_id)`);
  return { projectId, credentialsPath: keyPath };
}

export interface DemoAdmin {
  app: App;
  db: Firestore;
  auth: Auth;
  target: DemoTarget;
}

export function describeTarget(t: DemoTarget): string {
  return t.emulator
    ? `${t.projectId} on the emulator (Firestore ${t.emulator.firestore}${t.emulator.auth ? `, Auth ${t.emulator.auth}` : ''})`
    : `the REAL ${t.projectId} project`;
}

/** A named Admin app on the resolved target. Checks the id once more after init. */
export function initDemoAdmin(target: DemoTarget): DemoAdmin {
  assertDemoProjectId(target.projectId, 'initDemoAdmin');
  const existing = getApps().find((a) => a.name === DEMO_APP_NAME);
  const app =
    existing ??
    initializeApp(
      target.credentialsPath
        ? { credential: cert(target.credentialsPath), projectId: target.projectId }
        : { projectId: target.projectId },
      DEMO_APP_NAME,
    );
  assertDemoProjectId(app.options.projectId, 'initDemoAdmin (app options)');
  const db = getFirestore(app);
  if (!existing) db.settings({ ignoreUndefinedProperties: true });
  return { app, db, auth: getAuth(app), target };
}

/**
 * Guard plus init for a CLI entry point. Any refusal prints and exits 2 before
 * a single network call is made.
 */
export function demoAdminFromProcess(what: string, needsAuth: boolean): DemoAdmin {
  let target: DemoTarget;
  try {
    target = resolveDemoTarget(process.argv.slice(2), process.env, { what, needsAuth });
  } catch (err) {
    console.error((err as Error).message);
    process.exit(2);
  }
  console.log(`${what}: target is ${describeTarget(target)}`);
  return initDemoAdmin(target);
}
