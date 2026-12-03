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
