import { describe, expect, it } from 'vitest';

import { confirmedMustChange, passwordRedirect } from './password-gate';

/** Feeds a run of profile snapshots through the gate, as the app does. */
function run(snaps: ({ value: unknown; pending: boolean } | null)[]) {
  let confirmed: boolean | undefined;
  return snaps.map((s) => (confirmed = confirmedMustChange(confirmed, s)));
}

describe('confirmedMustChange', () => {
  it('ignores the optimistic lowering of a write the server then refuses', () => {
    // Server true, local write lowers it (pending), server refuses (rollback).
    expect(
      run([
        { value: true, pending: false },
        { value: false, pending: true },
        { value: true, pending: false },
      ]),
    ).toEqual([true, true, true]);
  });

  it('follows the write once the server accepts it', () => {
    expect(
      run([
        { value: true, pending: false },
        { value: false, pending: true },
        { value: false, pending: false },
      ]),
    ).toEqual([true, true, false]);
  });

  it('treats a missing field as not gated and no profile as unknown', () => {
    expect(confirmedMustChange(undefined, { value: undefined, pending: false })).toBe(false);
    expect(confirmedMustChange(true, null)).toBeUndefined();
  });
});

describe('passwordRedirect', () => {
  const at = (pathname: string, mustChange: boolean | undefined, signedIn = true) =>
    passwordRedirect({ signedIn, mustChange, pathname });

  it('sends a flagged account to the form and an unflagged one away from it', () => {
    expect(at('/home', true)).toBe('/change-password');
    expect(at('/messages/x', true)).toBe('/change-password');
    expect(at('/change-password', true)).toBeNull();
    expect(at('/change-password', false)).toBe('/home');
    expect(at('/home', false)).toBeNull();
  });

  it('does nothing while the flag is unknown or nobody is signed in', () => {
    expect(at('/home', undefined)).toBeNull();
    expect(at('/change-password', undefined)).toBeNull();
    expect(at('/home', true, false)).toBeNull();
  });

  it('cannot ping-pong through a refused write', () => {
    // On the form, the user saves; the write is refused. Every snapshot in
    // that sequence must leave the user on the form.
    const confirmed = run([
      { value: true, pending: false },
      { value: false, pending: true },
      { value: true, pending: false },
    ]);
    for (const c of confirmed) expect(at('/change-password', c)).toBeNull();
  });
});
