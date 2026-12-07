import 'server-only';

import { readFileSync } from 'node:fs';

import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

import { getOrInitDemoApp } from './demo-firestore-core';

/**
 * Admin SDK access to the Demo Conference project (`kgc-demo-event`, T522),
 * for the `/api/demo/*` routes only.
 *
 * A second, named firebase-admin app. Every refusal lives in
 * `demo-firestore-core.ts`: it throws unless the key's project is the demo
 * project, never reads the live credential variables, and never touches the
 * default app that `lib/firestore.ts` uses for KGC 2027.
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
  // Same setting as the live store, set once before the first read.
  if (created) getFirestore(app).settings({ ignoreUndefinedProperties: true });
  return app;
}

export function demoDb(): Firestore {
  return getFirestore(demoApp());
}

export function demoAuth(): Auth {
  return getAuth(demoApp());
}
