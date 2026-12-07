import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { DEMO_PEOPLE_PHOTO_PATH, DEMO_PROJECT_ID } from '@kgc/shared';
import { describe, expect, it } from 'vitest';

// @ts-expect-error plain .mjs, no types
import { DEMO_PROJECT, PEOPLE_PATH, buildDemoRules } from './build-rules.mjs';

const root = resolve(__dirname, '../..');
const live = readFileSync(resolve(root, 'firestore.rules'), 'utf8');

describe('firestore.demo.rules', () => {
  it('is exactly what build-rules.mjs makes from firestore.rules (no drift)', () => {
    expect(readFileSync(resolve(root, 'firestore.demo.rules'), 'utf8')).toBe(buildDemoRules(live));
  });

  it('uses the shared constants', () => {
    expect(DEMO_PROJECT).toBe(DEMO_PROJECT_ID);
    expect(PEOPLE_PATH).toBe(DEMO_PEOPLE_PHOTO_PATH);
  });

  it('differs from live only inside isOwnAvatarUrl', () => {
    const demo = buildDemoRules(live) as string;
    const strip = (s: string) => s.replace(/function isOwnAvatarUrl\(url\) \{[\s\S]*?\n      \}\n/, '');
    expect(strip(demo).replace(/^(\/\/.*\n)+\n/, '')).toBe(strip(live));
    expect(demo).toMatch(/kgc-conference-app-and-website\|kgc-demo-event\|demo-/);
  });

  it('fails loudly when the source pattern is missing', () => {
    expect(() => buildDemoRules(live.replace('demo-[a-z0-9-]+)[.](firebasestorage', 'x)[.](firebasestorage'))).toThrow(
      /bucket alternation/,
    );
    expect(() => buildDemoRules(live.replace('function isOwnAvatarUrl(url) {', 'function other(url) {'))).toThrow(
      /isOwnAvatarUrl definition/,
    );
  });
});
