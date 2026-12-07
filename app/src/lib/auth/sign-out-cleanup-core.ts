/**
 * What a sign-out takes off the phone (T531, from the T530 gate). Pure, so the
 * list is pinned by a test.
 *
 * One KGC account signs in to every conference, and a phone can pass from one
 * person to another (a colleague's phone, a registration desk, a reviewer's
 * device). Anything one person left in device storage that the next could see
 * or use goes at sign-out, in both conferences (`demo:` prefix, T522):
 *
 * - booth passport stamps (`kgc.booth-passport.<uid>`, and the device-wide
 *   key builds up to 7 used, which showed one person's stamps to the next);
 * - the cached badges (`kgc.badge.v1|v2.<uid>`): already keyed by uid so never
 *   shown to the next person, but each holds a `qrSecret`, the check-in
 *   credential, which must not stay on a phone its owner signed out of;
 * - the feedback name (`kgc.feedbackName.v1`), so the next tester on the
 *   shared review account is not sent as the last one.
 */
const PREFIXES = ['kgc.booth-passport', 'kgc.badge.', 'kgc.snap.'];
const EXACT = ['kgc.feedbackName.v1'];
const CONFERENCE_PREFIXES = ['', 'demo:'];

export function keysToClearOnSignOut(keys: readonly string[]): string[] {
  return keys.filter((k) =>
    CONFERENCE_PREFIXES.some((p) => {
      if (!k.startsWith(p)) return false;
      const rest = k.slice(p.length);
      return EXACT.includes(rest) || PREFIXES.some((x) => rest.startsWith(x));
    }),
  );
}
