/**
 * Organizer and Speaker in the mobile app (T599), the pure half.
 *
 * What the app and `firestore.rules` read:
 *
 * - The `roles` custom claim on the Auth token. `firestore.rules` checks it in
 *   `hasRole()` (`isOrganizer()` also needs `registered`), and session chat
 *   picks its Organizer or Speaker badge from it.
 * - `users/{uid}.roles`, which the Me tab reads to print "Organizer" under the
 *   person's name. `UserDoc.roles` says it is mirrored from the claim.
 *
 * So a change writes both, the claim first. Every other claim is carried over
 * untouched (`registered`, `eventId`, `exhibitorStaff`, `demo`, anything set by
 * hand), and so is every other role in the list: this screen moves only
 * `organizer` and `speaker`, one at a time.
 *
 * `attendee` always stays. Every app account is an attendee (T477), and the
 * sign-in paths stamp `['attendee']` only when the list is empty, so a list
 * emptied here would come back as `['attendee']` anyway.
 */

export const APP_ROLES = ['organizer', 'speaker'] as const;
export type AppRole = (typeof APP_ROLES)[number];

export const APP_ROLE_LABEL: Record<AppRole, string> = {
  organizer: 'Organizer',
  speaker: 'Speaker',
};

export function parseAppRole(value: unknown): AppRole | null {
  return typeof value === 'string' && (APP_ROLES as readonly string[]).includes(value) ? (value as AppRole) : null;
}

export type AppRoleIntent = 'grant' | 'revoke';

export function parseIntent(value: unknown): AppRoleIntent | null {
  return value === 'grant' || value === 'revoke' ? value : null;
}

/** The roles in a claim or a profile: strings only, each once, in the order held. */
export function rolesOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const r of value) {
    if (typeof r === 'string' && r && !out.includes(r)) out.push(r);
  }
  return out;
}

/**
 * The role list after granting or revoking one role. `attendee` first, then
 * every other role already held in its order, then the granted one.
 */
export function withRole(current: unknown, role: AppRole, grant: boolean): string[] {
  const held = rolesOf(current).filter((r) => r !== 'attendee' && r !== role);
  return ['attendee', ...held, ...(grant ? [role] : [])];
}

/** Same roles, whatever the order. */
export function sameRoles(a: unknown, b: unknown): boolean {
  const x = rolesOf(a);
  const y = rolesOf(b);
  return x.length === y.length && x.every((r) => y.includes(r));
}

/** Every claim kept, `roles` replaced. */
export function nextClaims(
  claims: Record<string, unknown> | undefined,
  role: AppRole,
  grant: boolean,
): Record<string, unknown> {
  const current = claims ?? {};
  return { ...current, roles: withRole(current.roles, role, grant) };
}

/** The app roles in a list, for display. */
export function appRolesIn(value: unknown): AppRole[] {
  const held = rolesOf(value);
  return APP_ROLES.filter((r) => held.includes(r));
}

/** One person on the screen. Shared with the client component, so it lives here. */
export interface AppPerson {
  /** Null for a ticket with no app account behind it. */
  uid: string | null;
  email: string;
  name: string;
  /** From the claim when there is an account, which is what the rules read. */
  roles: string[];
  /** Organizer or Speaker on the profile, when the claim says otherwise. */
  profileDiffers: boolean;
  /** Why the buttons are not offered, when they are not. */
  blocked?: string;
}

/** A role button's value: `grant:organizer`, `revoke:speaker`. */
export function parseChange(value: unknown): { role: AppRole; grant: boolean } | null {
  const [intent, role] = String(value ?? '').split(':');
  const r = parseAppRole(role);
  const i = parseIntent(intent);
  return r && i ? { role: r, grant: i === 'grant' } : null;
}

export const MIN_QUERY = 2;
export const MAX_QUERY = 120;

/** Trimmed and lower case, or null when too short to search on. */
export function normaliseQuery(value: unknown): string | null {
  const q = String(value ?? '').trim().toLowerCase().slice(0, MAX_QUERY);
  return q.length >= MIN_QUERY ? q : null;
}

/** A name or address containing the query, or a name containing every word of it. */
export function matchesQuery(person: { name?: unknown; email?: unknown }, q: string): boolean {
  const name = typeof person.name === 'string' ? person.name.toLowerCase() : '';
  const email = typeof person.email === 'string' ? person.email.toLowerCase() : '';
  if (name.includes(q) || email.includes(q)) return true;
  const words = q.split(/\s+/).filter(Boolean);
  return words.length > 1 && words.every((w) => name.includes(w));
}

/** The sentence shown after a change. */
export function changeMessage(who: string, role: AppRole, grant: boolean): string {
  return grant
    ? `${who} is now ${role === 'organizer' ? 'an' : 'a'} ${APP_ROLE_LABEL[role]} in the app.`
    : `${who} is no longer ${role === 'organizer' ? 'an' : 'a'} ${APP_ROLE_LABEL[role]} in the app.`;
}

/**
 * The holders list for the Admin Settings panel, or an error flag (T604 #4).
 *
 * The list reads Firebase Auth. A failure there used to reject the page's
 * `Promise.all` and take the whole Admin Settings screen down; now only this
 * panel says it could not load.
 */
export async function loadHoldersForPanel(
  load: () => Promise<AppPerson[]>,
  onError: (err: unknown) => void = (err) => console.error('[app-roles] could not list holders', err),
): Promise<{ people: AppPerson[]; failed: boolean }> {
  try {
    return { people: await load(), failed: false };
  } catch (err) {
    onError(err);
    return { people: [], failed: true };
  }
}
