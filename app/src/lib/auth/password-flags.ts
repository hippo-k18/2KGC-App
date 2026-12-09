/**
 * What the app writes to `users/{uid}` once a password has been set or
 * replaced: the one field that lowers the gate, and nothing else.
 *
 * `mustSetPassword` is deliberately absent (T480 round 2). The server stamps it
 * next to `mustChangePassword` on an account made by a code, but it is not on
 * the `users` update allowlist in `firestore.rules`, so a write that also
 * cleared it was refused as a whole. The flag never came down, Firestore rolled
 * the optimistic copy back, and the bounce between /home and /change-password
 * crashed the app ("Maximum update depth exceeded") on every launch.
 * `mustSetPassword` only picks the wording of the form while
 * `mustChangePassword` is up, so leaving it set changes nothing.
 *
 * `tests/rules/firestore.test.ts` writes this exact object against the rules.
 */
export function passwordSetFlags<T>(updatedAt: T): { mustChangePassword: false; updatedAt: T } {
  return { mustChangePassword: false, updatedAt };
}
