import { describe, expect, it } from 'vitest';

import { versionLabel } from './app-version-core';

describe('versionLabel', () => {
  it('names the version and the build', () => {
    expect(versionLabel('1.0.0', '3')).toBe('Version 1.0.0 (build 3)');
    expect(versionLabel('1.0.0', 3)).toBe('Version 1.0.0 (build 3)');
  });

  it('leaves out a missing build rather than printing undefined', () => {
    expect(versionLabel('1.0.0', null)).toBe('Version 1.0.0');
    expect(versionLabel('1.0.0', undefined)).toBe('Version 1.0.0');
    expect(versionLabel('1.0.0', ' ')).toBe('Version 1.0.0');
  });

  it('shows a build with no version, and nothing when both are missing', () => {
    expect(versionLabel(undefined, '7')).toBe('Build 7');
    expect(versionLabel(null, null)).toBe('');
  });
});
