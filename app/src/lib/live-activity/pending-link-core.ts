/**
 * The Live Activity's tap target, held until the app is past its entry (T529).
 *
 * The activity opens `kgc://agenda/<sessionId>` (or `kgc://agenda` when there
 * is no session). From a cold start the app first restores the KGC account,
 * then may show the profile setup, the tutorial or the picker (T522), and none
 * of those render the router's stack. A link routed straight away would be
 * dropped or land under the picker, so it is queued here and opened once the
 * chosen conference's tabs are showing.
 *
 * Pure, so the parsing and the queue decision are unit tested.
 */

/** A session id as the app writes it: Firestore ids, `dx-` demo ids. No slashes, no query. */
const ID = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * The in-app path for a Live Activity link, or null for any other link.
 *
 * Accepts the shapes expo-router hands to `redirectSystemPath`: the full URL
 * (`kgc://agenda/x`), a rooted path (`/agenda/x`) or a bare one (`agenda/x`),
 * with or without a trailing slash or query.
 */
export function liveActivityPath(raw: string): string | null {
  let path = raw.trim();
  const scheme = /^kgc:\/\//i.exec(path);
  if (scheme) path = path.slice(scheme[0].length);
  else if (/^[a-z][a-z0-9+.-]*:/i.test(path)) return null; // Any other scheme or https.
  path = path.split(/[?#]/)[0].replace(/^\/+/, '').replace(/\/+$/, '');
  const parts = path.split('/');
  if (parts[0] !== 'agenda') return null;
  if (parts.length === 1) return '/agenda';
  if (parts.length !== 2) return null;
  let id: string;
  try {
    id = decodeURIComponent(parts[1]);
  } catch {
    return null;
  }
  return ID.test(id) ? `/agenda/${id}` : null;
}

export type IncomingDecision =
  /** Hand the path to the router unchanged. */
  | { kind: 'pass' }
  /** Hold the target and send the router to `routeTo` (null: stay where it is). */
  | { kind: 'queue'; target: string; routeTo: string | null };

/**
 * What to do with an incoming link. A Live Activity link is queued on a cold
 * start (the entry has not run yet) and whenever the app is not past its
 * entry; it is passed through when the tabs are already showing.
 */
export function decideIncoming(input: { path: string; initial: boolean; appReady: boolean }): IncomingDecision {
  const target = liveActivityPath(input.path);
  if (!target) return { kind: 'pass' };
  if (input.appReady && !input.initial) return { kind: 'pass' };
  // A cold start goes to the index, which picks /home or /login as usual.
  return { kind: 'queue', target, routeTo: input.initial ? '/' : null };
}
