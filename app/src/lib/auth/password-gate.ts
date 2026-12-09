/**
 * The password gate, decided in one place (T480 round 3).
 *
 * Two screens used to decide it: the root navigator sent a flagged account to
 * /change-password, and that screen sent an unflagged one back to /home. Both
 * read the profile as the local cache had it, and `updateDoc` lowers a flag in
 * the cache before the server has accepted it. A refused write then raised it
 * again, each screen redirected to the other, and React stopped with "Maximum
 * update depth exceeded".
 *
 * Now only the root navigator redirects, in both directions, and only on a
 * value the server has confirmed: a snapshot carrying a pending local write
 * keeps the previous confirmed value. A refused write therefore never moves
 * anybody, and the form stays up with its error.
 */

/**
 * `mustChangePassword` as the server last confirmed it.
 *
 * - No profile (signed out, still loading, or never created): `undefined`,
 *   which redirects nowhere.
 * - A snapshot with a pending local write: whatever was confirmed before.
 * - Otherwise: only an explicit `true` counts. The field is absent on every
 *   account that never had a temporary password, and those must not be gated.
 */
export function confirmedMustChange(
  previous: boolean | undefined,
  snapshot: { value: unknown; pending: boolean } | null,
): boolean | undefined {
  if (!snapshot) return undefined;
  if (snapshot.pending) return previous;
  return snapshot.value === true;
}

export type PasswordRoute = '/change-password' | '/home' | null;

/** Where the gate sends this account from `pathname`, or `null` to stay. */
export function passwordRedirect(input: {
  signedIn: boolean;
  mustChange: boolean | undefined;
  pathname: string;
}): PasswordRoute {
  if (!input.signedIn || input.mustChange === undefined) return null;
  const onForm = input.pathname === '/change-password';
  if (input.mustChange && !onForm) return '/change-password';
  if (!input.mustChange && onForm) return '/home';
  return null;
}

/**
 * Everything the root navigator decides, in one place and one order (T498):
 * the temporary password first, then the first-run welcome, then the app.
 *
 * The T497 gate found sign-in to a flagged account crashing the release app
 * with "Maximum update depth exceeded" in 7 of 8 tries on iOS. The root used
 * to return a bare `<Redirect>` INSTEAD of its `<Stack>`, so the navigator was
 * torn down and rebuilt in the middle of the login screen's own redirect to
 * /home; the rebuilt stack started at `/`, which redirected to /home, which the
 * gate redirected again. Now the stack is always mounted, the root moves with
 * `router.replace` from an effect, and this function is the only thing that
 * says where to go. The welcome is an overlay, not a route, so it never
 * navigates at all.
 */
export type RootGate =
  | { kind: 'redirect'; to: Exclude<PasswordRoute, null> }
  | { kind: 'welcome' }
  | { kind: 'app' };

/** Paths the welcome never covers: signing in, the password form, the root. */
const NO_WELCOME = ['/login', '/change-password', '/'];

export function rootGate(input: {
  signedIn: boolean;
  /** `confirmedMustChange`: undefined until the profile has loaded. */
  mustChange: boolean | undefined;
  /** `welcomeNeeded`: undefined until it is known. */
  welcome: boolean | undefined;
  pathname: string;
}): RootGate {
  const to = passwordRedirect(input);
  if (to) return { kind: 'redirect', to };
  // The welcome waits for a confirmed "no temporary password", so it can
  // never open over (or before) the password form.
  if (
    input.signedIn &&
    input.mustChange === false &&
    input.welcome === true &&
    !NO_WELCOME.includes(input.pathname)
  ) {
    return { kind: 'welcome' };
  }
  return { kind: 'app' };
}
