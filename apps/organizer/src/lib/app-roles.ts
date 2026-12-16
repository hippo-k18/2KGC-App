import 'server-only';

import { getAuth, type UserRecord } from 'firebase-admin/auth';
import { FieldValue } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID } from '@kgc/shared';
import { lookupAppAccount } from '@kgc/scripts/src/lib/app-sign-in';
import { normaliseEmail } from '@kgc/scripts/src/lib/ids';
import {
  APP_ROLES,
  APP_ROLE_LABEL,
  appRolesIn,
  changeMessage,
  matchesQuery,
  rolesOf,
  sameRoles,
  withRole,
  type AppPerson,
  type AppRole,
} from './app-roles-core';
import { appendAudit } from './audit';
import { db } from './firestore';

/**
 * Organizer and Speaker in the mobile app (T599): who holds them, and the one
 * write that changes them. See `app-roles-core.ts` for what the app reads.
 *
 * Before this, only `npm run claims` (scripts/src/set-claims.ts) or the seed
 * could make somebody an organizer in the app.
 *
 * ── Which account ───────────────────────────────────────────────────────────
 *
 * The account is found the way app sign-in finds it (`lookupAppAccount`):
 * the uid derived from the address, then an account that holds the address
 * AND has proved it. Never an account that only holds it (T565). That matters
 * twice over here: a role makes an account "privileged", and sign-in adopts a
 * privileged account for its address even when the address is unverified. A
 * role granted to a squatter would hand the real owner's sign-in to it.
 *
 * ── When it reaches the phone ───────────────────────────────────────────────
 *
 * The profile changes at once (the Me tab listens to it). The claim is in the
 * ID token, which the Firebase SDK renews about once an hour while the app is
 * in use and on the next open after that, so the rules and the chat badge
 * follow within the hour. The app has no hook that makes it refresh sooner
 * for a role change, and the screen says "within an hour".
 */

export type { AppPerson };

export type AppRoleResult = { ok: true; message: string; roles: string[] } | { ok: false; error: string };

const SEARCH_LIMIT = 20;
const NO_ACCOUNT = 'No app account yet. They need to sign in to the app once.';

interface ProfileRow {
  uid: string;
  email: string;
  name: string;
  roles: string[];
  demo: boolean;
}

function profileRow(id: string, d: FirebaseFirestore.DocumentData): ProfileRow {
  return {
    uid: id,
    email: typeof d.email === 'string' ? normaliseEmail(d.email) : '',
    name: typeof d.name === 'string' ? d.name : '',
    roles: rolesOf(d.roles),
    demo: d.demo === true,
  };
}

/** Auth records for these uids, by uid. Missing accounts are simply absent. */
async function accountsFor(uids: string[]): Promise<Map<string, UserRecord>> {
  const out = new Map<string, UserRecord>();
  for (let i = 0; i < uids.length; i += 100) {
    const res = await getAuth().getUsers(uids.slice(i, i + 100).map((uid) => ({ uid })));
    for (const u of res.users) out.set(u.uid, u);
  }
  return out;
}

function toPerson(p: ProfileRow, account: UserRecord | undefined): AppPerson {
  if (!account) {
    return { uid: p.uid, email: p.email, name: p.name, roles: p.roles, profileDiffers: false, blocked: NO_ACCOUNT };
  }
  const claims = (account.customClaims ?? {}) as Record<string, unknown>;
  const roles = rolesOf(claims.roles);
  return {
    uid: p.uid,
    email: p.email,
    name: p.name || account.displayName || '',
    roles,
    profileDiffers: !sameRoles(appRolesIn(roles), appRolesIn(p.roles)),
    ...(p.demo || claims.demo === true ? { blocked: 'The shared demo login. It cannot hold a role.' } : {}),
  };
}

/**
 * App profiles and tickets whose name or address contains the query. A whole
 * read of the event's profiles: about a thousand small documents, on a screen
 * only owners open.
 */
export async function searchAppPeople(q: string): Promise<AppPerson[]> {
  const [users, regs] = await Promise.all([
    db().collection(COLLECTIONS.users).where('eventId', '==', EVENT_ID).select('name', 'email', 'roles', 'demo').get(),
    db().collection(COLLECTIONS.registrations).where('eventId', '==', EVENT_ID).select('name', 'email', 'status', 'demo').get(),
  ]);
  const profiles = users.docs.map((d) => profileRow(d.id, d.data())).filter((p) => matchesQuery(p, q));
  const known = new Set(users.docs.map((d) => normaliseEmail(String(d.get('email') ?? ''))));

  const shown = profiles.slice(0, SEARCH_LIMIT);
  const accounts = await accountsFor(shown.map((p) => p.uid));
  const people = shown.map((p) => toPerson(p, accounts.get(p.uid)));

  // A ticket with no profile behind it: listed so the owner learns why there
  // is nothing to press, not left wondering whether the search missed them.
  const seen = new Set<string>();
  for (const d of regs.docs) {
    if (people.length >= SEARCH_LIMIT) break;
    const r = d.data();
    const email = normaliseEmail(String(r.email ?? ''));
    if (!email || r.demo === true || r.status === 'transferred' || known.has(email) || seen.has(email)) continue;
    if (!matchesQuery({ name: r.name, email }, q)) continue;
    seen.add(email);
    people.push({ uid: null, email, name: typeof r.name === 'string' ? r.name : '', roles: [], profileDiffers: false, blocked: NO_ACCOUNT });
  }
  return people;
}

/** Everybody whose profile lists Organizer or Speaker, with what their claim says. */
export async function listAppRoleHolders(): Promise<AppPerson[]> {
  // `array-contains-any` alone uses the automatic single-field index; the
  // event filter is applied here so no composite index is needed.
  const snap = await db().collection(COLLECTIONS.users).where('roles', 'array-contains-any', [...APP_ROLES]).get();
  const rows = snap.docs.filter((d) => d.get('eventId') === EVENT_ID).map((d) => profileRow(d.id, d.data()));
  const accounts = await accountsFor(rows.map((r) => r.uid));
  return rows
    .map((r) => toPerson(r, accounts.get(r.uid)))
    .sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email));
}

/**
 * Grant or revoke one role. Writes the claim, then the profile, then the
 * audit entry. Every other claim and every other role is kept.
 */
export async function setAppRole(input: {
  email: string;
  /** The account the owner saw in the list, so a stale row cannot reach a different one. */
  uid: string;
  role: AppRole;
  grant: boolean;
  actor: string;
}): Promise<AppRoleResult> {
  const email = normaliseEmail(input.email);
  if (!email || !email.includes('@')) return { ok: false, error: 'Pick a person from the search first.' };

  const store = db(); // first: it initialises the Admin app getAuth() uses
  const auth = getAuth();
  const { account } = await lookupAppAccount(auth, email);
  if (!account) return { ok: false, error: `${email}: ${NO_ACCOUNT}` };
  if (input.uid && account.uid !== input.uid) {
    return { ok: false, error: 'That person’s app account has changed. Search again.' };
  }

  const claims = { ...((account.customClaims ?? {}) as Record<string, unknown>) };
  if (claims.demo === true) return { ok: false, error: 'The shared demo login cannot hold a role.' };

  const profileRef = store.collection(COLLECTIONS.users).doc(account.uid);
  const profile = await profileRef.get();
  // The app writes the full profile only when none exists, so a profile made
  // here with just `roles` would leave them with a blank one for good.
  if (!profile.exists) return { ok: false, error: `${email}: ${NO_ACCOUNT}` };
  if (profile.get('demo') === true) return { ok: false, error: 'The shared demo login cannot hold a role.' };

  const before = rolesOf(claims.roles);
  const profileBefore = rolesOf(profile.get('roles'));
  const after = withRole(before, input.role, input.grant);
  const who = String(profile.get('name') ?? '') || email;

  if (sameRoles(before, after) && sameRoles(profileBefore, after)) {
    return {
      ok: true,
      roles: after,
      message: input.grant
        ? `${who} is already ${input.role === 'organizer' ? 'an' : 'a'} ${APP_ROLE_LABEL[input.role]} in the app.`
        : `${who} is not ${input.role === 'organizer' ? 'an' : 'a'} ${APP_ROLE_LABEL[input.role]} in the app.`,
    };
  }

  // Claim first: it is what the rules read. A profile left behind is a wrong
  // label on Me; a claim left behind would be a wrong permission.
  await auth.setCustomUserClaims(account.uid, { ...claims, roles: after });
  await profileRef.update({ roles: after, updatedAt: FieldValue.serverTimestamp() });

  await appendAudit({
    actor: input.actor,
    action: input.grant ? 'appRole.grant' : 'appRole.revoke',
    source: 'dashboard',
    targetPath: `${COLLECTIONS.users}/${account.uid}`,
    targetId: account.uid,
    subject: who,
    before: { roles: before, ...(sameRoles(profileBefore, before) ? {} : { profileRoles: profileBefore }) },
    after: { roles: after },
  });

  // Every app sign-in stamps `registered`; an account without it (a cancelled
  // ticket on an attendee-only account) gets it back at its next sign-in.
  const closed = claims.registered !== true && input.grant;
  return {
    ok: true,
    roles: after,
    message:
      changeMessage(who, input.role, input.grant) +
      (closed ? ' Their app access is off right now, so it applies once they sign in again.' : ' It reaches their phone within an hour.'),
  };
}
