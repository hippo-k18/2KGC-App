import 'server-only';

import { readFileSync } from 'node:fs';

import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

import { demoCredentialsSet, getOrInitDemoApp } from './demo-firestore-core';

/**
 * The Demo Conference project (`kgc-demo-event`, T522), for the dashboard's
 * App Feedback page only, which lists demo feedback beside live feedback.
 *
 * A second, named firebase-admin app, guarded by `demo-firestore-core.ts`: it
 * throws unless the key is for the demo project, never reads the live
 * credential variables and never touches the default app. Read-only by use:
 * only `demoDbIfConfigured()` is exported and nothing here writes. (An Admin
 * SDK key itself cannot be made read-only; give the demo key a viewer role if
 * that matters.)
 */
function demoApp(): App {
  const { app, created } = getOrInitDemoApp<App>(
    {
      getApps,
      initializeApp: (options, name) => initializeApp(options as Parameters<typeof initializeApp>[0], name),
      cert: (sa) => cert(sa),
    },
    process.env,
    (p) => readFileSync(p, 'utf8'),
  );
  if (created) getFirestore(app).settings({ ignoreUndefinedProperties: true });
  return app;
}

/** The demo store, or null when no demo key is set on this server. */
export function demoDbIfConfigured(): Firestore | null {
  if (!demoCredentialsSet(process.env)) return null;
  return getFirestore(demoApp());
}
