/**
 * The guard on the Demo Conference admin app (T522): it is always a named app,
 * only for `kgc-demo-event`, and only from the DEMO_* credential variables.
 */
import { DEMO_PROJECT_ID, LIVE_PROJECT_ID } from '@kgc/shared';
import { describe, expect, it, vi } from 'vitest';

import * as webCore from '../../apps/web/src/lib/demo-firestore-core';
import * as dashCore from '../../apps/organizer/src/lib/demo-firestore-core';
import type { AdminAppApi } from '../../apps/web/src/lib/demo-firestore-core';

type FakeApp = { name: string; options: { projectId?: string; credential?: unknown } };

function key(projectId: string) {
  return JSON.stringify({
    project_id: projectId,
    client_email: `sa@${projectId}.iam.gserviceaccount.com`,
    private_key: '-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----\\n',
  });
}

function fakeApi(existing: FakeApp[] = []) {
  const apps = [...existing];
  const api: AdminAppApi<FakeApp> & { initializeApp: ReturnType<typeof vi.fn> } = {
    getApps: () => apps,
    initializeApp: vi.fn((options: { projectId: string; credential?: unknown }, name: string) => {
      const app = { name, options };
      apps.push(app);
      return app;
    }),
    cert: (sa) => ({ cert: sa }),
  };
  return { api, apps };
}

const noFile = () => {
  throw new Error('ENOENT');
};

describe.each([
  ['www', webCore],
  ['dashboard', dashCore],
])('%s copy', (_name, core) => {
  const { DEMO_APP_NAME, demoConfigured, getOrInitDemoApp, planDemoApp } = core;

  describe('planDemoApp', () => {
    it('accepts an inline demo key and restores the PEM newlines', () => {
      const plan = planDemoApp({ DEMO_FIREBASE_SERVICE_ACCOUNT: key(DEMO_PROJECT_ID) }, noFile);
      expect(plan.mode).toBe('credential');
      if (plan.mode !== 'credential') return;
      expect(plan.projectId).toBe(DEMO_PROJECT_ID);
      expect(plan.source).toBe('inline');
      expect(plan.serviceAccount.privateKey).toContain('\nabc\n');
    });

    it('accepts a demo key from a path', () => {
      const plan = planDemoApp({ DEMO_GOOGLE_APPLICATION_CREDENTIALS: '/k.json' }, () => key(DEMO_PROJECT_ID));
      expect(plan).toMatchObject({ mode: 'credential', source: 'path', projectId: DEMO_PROJECT_ID });
    });

    it('refuses the live project id, by name', () => {
      expect(() => planDemoApp({ DEMO_FIREBASE_SERVICE_ACCOUNT: key(LIVE_PROJECT_ID) }, noFile)).toThrow(
        /LIVE project/,
      );
      expect(() => planDemoApp({ DEMO_GOOGLE_APPLICATION_CREDENTIALS: '/k.json' }, () => key(LIVE_PROJECT_ID))).toThrow(
        /LIVE project/,
      );
    });

    it('refuses any other project id', () => {
      expect(() => planDemoApp({ DEMO_FIREBASE_SERVICE_ACCOUNT: key('someone-else') }, noFile)).toThrow(
        /not kgc-demo-event/,
      );
      expect(() =>
        planDemoApp({ DEMO_FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ client_email: 'a', private_key: 'b' }) }, noFile),
      ).toThrow(/not kgc-demo-event/);
    });

    it('refuses missing credentials and never falls back to the live variables', () => {
      expect(() => planDemoApp({}, noFile)).toThrow(/without credentials/);
      expect(() =>
        planDemoApp(
          {
            // Even a key for the demo project in the LIVE variables is not read.
            FIREBASE_SERVICE_ACCOUNT: key(DEMO_PROJECT_ID),
            GOOGLE_APPLICATION_CREDENTIALS: '/live.json',
          },
          () => key(DEMO_PROJECT_ID),
        ),
      ).toThrow(/without credentials/);
    });

    it('refuses unreadable or malformed keys', () => {
      expect(() => planDemoApp({ DEMO_GOOGLE_APPLICATION_CREDENTIALS: '/nope.json' }, noFile)).toThrow(/can't be read/);
      expect(() => planDemoApp({ DEMO_FIREBASE_SERVICE_ACCOUNT: '{not json' }, noFile)).toThrow(/not a valid/);
      expect(() =>
        planDemoApp({ DEMO_FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ project_id: DEMO_PROJECT_ID }) }, noFile),
      ).toThrow(/client_email or private_key/);
    });

    it('uses the demo project id, with no credential, on the emulator', () => {
      expect(
        planDemoApp({ FIRESTORE_EMULATOR_HOST: 'localhost:8542', GCLOUD_PROJECT: LIVE_PROJECT_ID }, noFile),
      ).toEqual({
        mode: 'emulator',
        projectId: DEMO_PROJECT_ID,
      });
    });

    it('knows when the demo is configured', () => {
      expect(demoConfigured({})).toBe(false);
      expect(demoConfigured({ FIREBASE_SERVICE_ACCOUNT: 'x', GOOGLE_APPLICATION_CREDENTIALS: '/x' })).toBe(false);
      expect(demoConfigured({ DEMO_FIREBASE_SERVICE_ACCOUNT: 'x' })).toBe(true);
      expect(demoConfigured({ DEMO_GOOGLE_APPLICATION_CREDENTIALS: '/x' })).toBe(true);
      expect(demoConfigured({ FIRESTORE_EMULATOR_HOST: 'localhost:8542' })).toBe(true);
    });
  });

  describe('getOrInitDemoApp', () => {
    it('makes a NAMED app for the demo project and leaves the default app alone', () => {
      const live: FakeApp = { name: '[DEFAULT]', options: { projectId: LIVE_PROJECT_ID } };
      const { api, apps } = fakeApi([live]);
      const { app, created } = getOrInitDemoApp(api, { DEMO_FIREBASE_SERVICE_ACCOUNT: key(DEMO_PROJECT_ID) }, noFile);

      expect(created).toBe(true);
      expect(app.name).toBe(DEMO_APP_NAME);
      expect(app.options.projectId).toBe(DEMO_PROJECT_ID);
      expect(api.initializeApp).toHaveBeenCalledTimes(1);
      expect(api.initializeApp.mock.calls[0][1]).toBe(DEMO_APP_NAME);
      // The default app is untouched and is never what comes back.
      expect(apps[0]).toBe(live);
      expect(live.options.projectId).toBe(LIVE_PROJECT_ID);
    });

    it('never initialises anything, default or named, when it refuses', () => {
      const { api } = fakeApi();
      expect(() => getOrInitDemoApp(api, { DEMO_FIREBASE_SERVICE_ACCOUNT: key(LIVE_PROJECT_ID) }, noFile)).toThrow();
      expect(() => getOrInitDemoApp(api, {}, noFile)).toThrow();
      expect(api.initializeApp).not.toHaveBeenCalled();
    });

    it('reuses the named app, and refuses one that was made for another project', () => {
      const { api } = fakeApi([{ name: DEMO_APP_NAME, options: { projectId: DEMO_PROJECT_ID } }]);
      expect(getOrInitDemoApp(api, {}, noFile).created).toBe(false);
      expect(api.initializeApp).not.toHaveBeenCalled();

      const bad = fakeApi([{ name: DEMO_APP_NAME, options: { projectId: LIVE_PROJECT_ID } }]);
      expect(() => getOrInitDemoApp(bad.api, { DEMO_FIREBASE_SERVICE_ACCOUNT: key(DEMO_PROJECT_ID) }, noFile)).toThrow(
        /LIVE/,
      );
    });

    it('makes the emulator app with the demo id and no credential', () => {
      const { api } = fakeApi();
      getOrInitDemoApp(api, { FIRESTORE_EMULATOR_HOST: 'localhost:8542' }, noFile);
      expect(api.initializeApp).toHaveBeenCalledWith({ projectId: DEMO_PROJECT_ID }, DEMO_APP_NAME);
    });
  });
});

describe('dashboard demo gate', () => {
  it('needs a demo key; the emulator alone does not turn it on', () => {
    expect(dashCore.demoCredentialsSet({})).toBe(false);
    expect(dashCore.demoCredentialsSet({ FIRESTORE_EMULATOR_HOST: 'localhost:8542' })).toBe(false);
    expect(dashCore.demoCredentialsSet({ FIREBASE_SERVICE_ACCOUNT: 'x' })).toBe(false);
    expect(dashCore.demoCredentialsSet({ DEMO_FIREBASE_SERVICE_ACCOUNT: 'x' })).toBe(true);
    expect(dashCore.demoCredentialsSet({ DEMO_GOOGLE_APPLICATION_CREDENTIALS: '/x' })).toBe(true);
  });
});
