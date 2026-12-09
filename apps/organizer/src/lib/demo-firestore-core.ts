/*
 * A copy of `apps/web/src/lib/demo-firestore-core.ts`, because the two apps
 * are separate installs and may not import each other. Keep them identical:
 * `tests/demo-www/demo-firestore-core.test.ts` runs the same cases against both.
 */
import { DEMO_PROJECT_ID, assertDemoProjectId } from '@kgc/shared';

/**
 * The guard behind `demo-firestore.ts`: which firebase-admin app the Demo
 * Conference routes get, and the refusals that keep it off the live project.
 *
 * Pure, with firebase-admin passed in, so it is testable without `server-only`,
 * an emulator or a key. `demo-firestore.ts` wires in the real functions.
 *
 * The rules:
 *  - Always a NAMED app (`DEMO_APP_NAME`). Never `initializeApp()` without a
 *    name, which would make it the default app that `db()` uses for live.
 *  - Credentials come only from `DEMO_FIREBASE_SERVICE_ACCOUNT` (inline JSON)
 *    or `DEMO_GOOGLE_APPLICATION_CREDENTIALS` (a path). The live variables
 *    `FIREBASE_SERVICE_ACCOUNT` and `GOOGLE_APPLICATION_CREDENTIALS` are never
 *    read here, so a missing demo key can't fall through to the live one.
 *  - The key's `project_id` must be exactly `DEMO_PROJECT_ID`, checked before
 *    anything is initialised. A live key is refused by name.
 *  - With `FIRESTORE_EMULATOR_HOST` set, the app is made with projectId
 *    `DEMO_PROJECT_ID` and no credential: the emulator keeps each project id's
 *    data apart, so it can't read or write the live namespace.
 */
export const DEMO_APP_NAME = 'kgc-demo';

export const DEMO_INLINE_ENV = 'DEMO_FIREBASE_SERVICE_ACCOUNT';
export const DEMO_PATH_ENV = 'DEMO_GOOGLE_APPLICATION_CREDENTIALS';

export interface ServiceAccountShape {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export type DemoAppPlan =
  | { mode: 'emulator'; projectId: string }
  | { mode: 'credential'; projectId: string; source: 'inline' | 'path'; serviceAccount: ServiceAccountShape };

type Env = Record<string, string | undefined>;

/** True when the demo routes can run at all on this server. */
export function demoConfigured(env: Env): boolean {
  return Boolean(env.FIRESTORE_EMULATOR_HOST || env[DEMO_INLINE_ENV] || env[DEMO_PATH_ENV]);
}

function parseKey(raw: string, from: string): Record<string, string> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object') return parsed as Record<string, string>;
  } catch {
    // fall through
  }
  throw new Error(`${from} is not a valid service-account JSON file.`);
}

/**
 * Decide how the demo app is made. Throws on every unsafe or incomplete
 * configuration; never returns a plan for any project but the demo one.
 */
export function planDemoApp(env: Env, readFile: (path: string) => string): DemoAppPlan {
  if (env.FIRESTORE_EMULATOR_HOST) {
    return { mode: 'emulator', projectId: DEMO_PROJECT_ID };
  }

  const inline = env[DEMO_INLINE_ENV];
  const keyPath = env[DEMO_PATH_ENV];

  let parsed: Record<string, string>;
  let source: 'inline' | 'path';
  if (inline) {
    parsed = parseKey(inline, DEMO_INLINE_ENV);
    source = 'inline';
  } else if (keyPath) {
    let raw: string;
    try {
      raw = readFile(keyPath);
    } catch {
      throw new Error(`${DEMO_PATH_ENV} points at ${keyPath}, which can't be read.`);
    }
    parsed = parseKey(raw, DEMO_PATH_ENV);
    source = 'path';
  } else {
    throw new Error(
      `Refusing to start the Demo Conference admin app without credentials. Set ${DEMO_INLINE_ENV} ` +
        `(inline JSON) or ${DEMO_PATH_ENV} (a path) to a ${DEMO_PROJECT_ID} service account.`,
    );
  }

  const projectId = assertDemoProjectId(parsed.project_id, 'the Demo Conference admin app');
  if (!parsed.client_email || !parsed.private_key) {
    throw new Error(
      `The ${source === 'inline' ? DEMO_INLINE_ENV : DEMO_PATH_ENV} key has no client_email or private_key.`,
    );
  }
  return {
    mode: 'credential',
    projectId,
    source,
    serviceAccount: {
      projectId,
      clientEmail: parsed.client_email,
      // Same handling as lib/firestore.ts: a key pasted into an env file keeps
      // its newlines as the two characters backslash-n.
      privateKey: parsed.private_key.replace(/\\n/g, '\n'),
    },
  };
}

/** The slice of firebase-admin/app this needs, so a test can pass fakes. */
export interface AdminAppApi<App extends { name: string; options: { projectId?: string } }> {
  getApps: () => App[];
  initializeApp: (options: { projectId: string; credential?: unknown }, name: string) => App;
  cert: (sa: ServiceAccountShape) => unknown;
}

/**
 * The named demo app, made once. An existing app with the demo name is checked
 * again, so nothing can have made it for another project first.
 */
export function getOrInitDemoApp<App extends { name: string; options: { projectId?: string } }>(
  api: AdminAppApi<App>,
  env: Env,
  readFile: (path: string) => string,
): { app: App; created: boolean } {
  const existing = api.getApps().find((a) => a.name === DEMO_APP_NAME);
  if (existing) {
    assertDemoProjectId(existing.options.projectId, 'the Demo Conference admin app');
    return { app: existing, created: false };
  }

  const plan = planDemoApp(env, readFile);
  const app =
    plan.mode === 'emulator'
      ? api.initializeApp({ projectId: plan.projectId }, DEMO_APP_NAME)
      : api.initializeApp({ projectId: plan.projectId, credential: api.cert(plan.serviceAccount) }, DEMO_APP_NAME);
  assertDemoProjectId(app.options.projectId, 'the Demo Conference admin app');
  return { app, created: true };
}

/**
 * The dashboard reads the Demo Conference only when a demo key is set. Unlike
 * www, the emulator alone does not turn it on, so a seeded smoke run of the
 * dashboard behaves exactly as before.
 */
export function demoCredentialsSet(env: Env): boolean {
  return Boolean(env[DEMO_INLINE_ENV] || env[DEMO_PATH_ENV]);
}
