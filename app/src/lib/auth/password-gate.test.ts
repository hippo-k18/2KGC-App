import { describe, expect, it } from 'vitest';

import { confirmedMustChange, passwordRedirect, rootGate } from './password-gate';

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

describe('rootGate', () => {
  const gate = (
    pathname: string,
    mustChange: boolean | undefined,
    welcome: boolean | undefined,
    signedIn = true,
  ) => rootGate({ signedIn, mustChange, welcome, pathname });

  it('puts the temporary password before the welcome, and the welcome before the app', () => {
    expect(gate('/home', true, true)).toEqual({ kind: 'redirect', to: '/change-password' });
    expect(gate('/change-password', true, true)).toEqual({ kind: 'app' });
    expect(gate('/change-password', false, true)).toEqual({ kind: 'redirect', to: '/home' });
    expect(gate('/home', false, true)).toEqual({ kind: 'welcome' });
    expect(gate('/home', false, false)).toEqual({ kind: 'app' });
  });

  it('shows the welcome only once the password flag is confirmed down', () => {
    expect(gate('/home', undefined, true)).toEqual({ kind: 'app' });
    expect(gate('/home', false, undefined)).toEqual({ kind: 'app' });
  });

  it('never covers sign-in, the form or the root with the welcome', () => {
    for (const p of ['/login', '/change-password', '/']) {
      expect(gate(p, false, true).kind).not.toBe('welcome');
    }
    expect(gate('/home', false, true, false)).toEqual({ kind: 'app' });
  });

  /**
   * The T497 crash, replayed: sign in to a flagged account. The login screen
   * sends you to /home, the root sends you on to the form, and every later
   * render must settle. Each redirect moves the path; a loop would never stop.
   */
  it('settles in at most one redirect for every sign-in ordering', () => {
    const orders: { mustChange: boolean | undefined; path: string }[][] = [
      // Profile arrives after the login screen has moved to /home.
      [
        { mustChange: undefined, path: '/login' },
        { mustChange: undefined, path: '/home' },
        { mustChange: true, path: '/home' },
      ],
      // Profile arrives first, while still on /login.
      [
        { mustChange: true, path: '/login' },
        { mustChange: true, path: '/home' },
      ],
      // Starts at the root route.
      [
        { mustChange: undefined, path: '/' },
        { mustChange: true, path: '/' },
        { mustChange: true, path: '/home' },
      ],
    ];
    for (const steps of orders) {
      let path = '';
      let redirects = 0;
      for (const step of steps) {
        path = redirects ? path : step.path;
        for (let guard = 0; guard < 10; guard++) {
          const g = gate(path, step.mustChange, true);
          if (g.kind !== 'redirect') break;
          redirects += 1;
          path = g.to;
        }
      }
      expect(path).toBe('/change-password');
      expect(redirects).toBe(1);
      // And once there, the gate stays put for the whole session.
      expect(gate('/change-password', true, true)).toEqual({ kind: 'app' });
    }
  });
});
