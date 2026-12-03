import { describe, expect, it } from 'vitest';

import { passwordSetFlags } from './password-flags';

/**
 * The rules accept only allowlisted keys on a `users` update, and
 * `mustSetPassword` is not one of them. Clearing it in the same write is what
 * stranded every new code account behind a crashing password screen (T480
 * round 2). The emulator test in tests/rules writes this object for real.
 */
describe('passwordSetFlags', () => {
  it('lowers only mustChangePassword', () => {
    expect(Object.keys(passwordSetFlags('t')).sort()).toEqual(['mustChangePassword', 'updatedAt']);
    expect(passwordSetFlags('t').mustChangePassword).toBe(false);
  });
});
