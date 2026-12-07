import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

import { DEMO_PROJECT_ID, LIVE_PROJECT_ID } from '@kgc/shared';
import { describe, expect, it } from 'vitest';

import { projectFlag, resolveDemoTarget } from './guard';

const EMU = { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8532', FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9532' };
const opts = { what: 'test', needsAuth: true };
const key = (project_id: unknown) => () => JSON.stringify({ project_id });

describe('resolveDemoTarget', () => {
  it('accepts exactly the demo id, from the flag or the env', () => {
    expect(resolveDemoTarget(['--project', DEMO_PROJECT_ID], EMU, opts).projectId).toBe(DEMO_PROJECT_ID);
    expect(resolveDemoTarget([`--project=${DEMO_PROJECT_ID}`], EMU, opts).projectId).toBe(DEMO_PROJECT_ID);
    expect(resolveDemoTarget([], { ...EMU, GCLOUD_PROJECT: DEMO_PROJECT_ID }, opts).emulator?.firestore).toBe('127.0.0.1:8532');
  });

  it('refuses the live id by name, from any source, even beside the demo id', () => {
    expect(() => resolveDemoTarget(['--project', LIVE_PROJECT_ID], EMU, opts)).toThrow(/LIVE project/);
    expect(() => resolveDemoTarget([], { ...EMU, GCLOUD_PROJECT: LIVE_PROJECT_ID }, opts)).toThrow(/LIVE project/);
    expect(() =>
      resolveDemoTarget(['--project', DEMO_PROJECT_ID], { ...EMU, GCLOUD_PROJECT: LIVE_PROJECT_ID }, opts),
    ).toThrow(/LIVE project/);
    expect(() =>
      resolveDemoTarget(['--project', DEMO_PROJECT_ID], { ...EMU, GOOGLE_CLOUD_PROJECT: LIVE_PROJECT_ID }, opts),
    ).toThrow(/LIVE project/);
  });

  it('refuses unset: there is no default', () => {
    expect(() => resolveDemoTarget([], EMU, opts)).toThrow(/no project given/);
    expect(() => resolveDemoTarget(['--project', ''], EMU, opts)).toThrow(/no project given/);
  });

  it('refuses any other id and disagreeing sources', () => {
    expect(() => resolveDemoTarget(['--project', 'demo-kgc'], EMU, opts)).toThrow(/not kgc-demo-event/);
    expect(() => resolveDemoTarget(['--project', 'kgc-demo-event-2'], EMU, opts)).toThrow(/not kgc-demo-event/);
    expect(() =>
      resolveDemoTarget(['--project', DEMO_PROJECT_ID], { ...EMU, GCLOUD_PROJECT: 'other' }, opts),
    ).toThrow(/ambiguous/);
  });

  it('refuses half an emulator setup when Auth is used', () => {
    const env = { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8532', GCLOUD_PROJECT: DEMO_PROJECT_ID };
    expect(() => resolveDemoTarget([], env, opts)).toThrow(/FIREBASE_AUTH_EMULATOR_HOST/);
    expect(resolveDemoTarget([], env, { ...opts, needsAuth: false }).emulator?.auth).toBeUndefined();
    expect(() =>
      resolveDemoTarget([], { FIREBASE_AUTH_EMULATOR_HOST: 'x:1', GCLOUD_PROJECT: DEMO_PROJECT_ID }, opts),
    ).toThrow(/FIRESTORE_EMULATOR_HOST is not/);
  });

  it('off the emulator, requires a demo key and checks its project_id', () => {
    const env = { GCLOUD_PROJECT: DEMO_PROJECT_ID, GOOGLE_APPLICATION_CREDENTIALS: '/live.json' };
    expect(() => resolveDemoTarget([], env, opts)).toThrow(/without credentials/);
    const withKey = { ...env, DEMO_GOOGLE_APPLICATION_CREDENTIALS: '/k.json' };
    expect(resolveDemoTarget([], withKey, { ...opts, readFile: key(DEMO_PROJECT_ID) }).credentialsPath).toBe('/k.json');
    expect(() => resolveDemoTarget([], withKey, { ...opts, readFile: key(LIVE_PROJECT_ID) })).toThrow(/LIVE project/);
    expect(() => resolveDemoTarget([], withKey, { ...opts, readFile: key('other') })).toThrow(/key's project_id/);
    expect(() => resolveDemoTarget([], withKey, { ...opts, readFile: () => 'not json' })).toThrow(/cannot read the key/);
  });

  it('reads --project in both spellings', () => {
    expect(projectFlag(['--x', '--project', 'a'])).toBe('a');
    expect(projectFlag(['--project=b'])).toBe('b');
    expect(projectFlag([])).toBeUndefined();
  });
});

/**
 * The real entry points, run as a user would, with NO emulator running: the
 * guard must refuse before any network call, exit 2, and say why.
 */
describe('the CLIs refuse before touching anything', () => {
  const root = resolve(__dirname, '../..');
  const tsx = resolve(root, 'node_modules/.bin/tsx');
  const run = (script: string, args: string[], env: Record<string, string>) => {
    const base: Record<string, string | undefined> = { ...process.env, ...EMU, ...env };
    delete base.NODE_OPTIONS;
    if (!('GCLOUD_PROJECT' in env)) delete base.GCLOUD_PROJECT;
    delete base.GOOGLE_CLOUD_PROJECT;
    return spawnSync(tsx, [resolve(root, 'scripts/demo', script), ...args], {
      cwd: resolve(root, 'scripts'),
      env: base as NodeJS.ProcessEnv,
      encoding: 'utf8',
      timeout: 60_000,
    });
  };

  for (const script of ['seed.ts', 'reset.ts', 'alive.ts', 'organizer.ts']) {
    const extra = script === 'reset.ts' ? ['--hard'] : script === 'organizer.ts' ? ['a@b.test'] : [];
    it(`${script} refuses the live id`, () => {
      const r = run(script, ['--project', LIVE_PROJECT_ID, ...extra], {});
      expect(r.status).toBe(2);
      expect(r.stderr).toMatch(/LIVE project/);
    });
    it(`${script} refuses unset`, () => {
      const r = run(script, extra, {});
      expect(r.status).toBe(2);
      expect(r.stderr).toMatch(/no project given/);
    });
    it(`${script} refuses another id`, () => {
      const r = run(script, extra, { GCLOUD_PROJECT: 'some-other-project' });
      expect(r.status).toBe(2);
      expect(r.stderr).toMatch(/not kgc-demo-event/);
    });
  }
});
