import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { SPONSOR_SELF_ONBOARDING, type TeamRole } from '@kgc/shared';
import { CALL_SESSION_TYPES } from '@kgc/scripts/src/lib/cfp-core';

/**
 * Team access: which role opens which screen, and the two secrets a member
 * holds — a passphrase and, once, a link to set it.
 *
 * Pure, so `tests/programme/team-core.test.ts` can pin it. `lib/auth.ts` is the
 * only caller that decides anything from `canOpen()`; `lib/team.ts` owns the
 * documents. Nothing here reads Firestore, a cookie or the environment.
 *
 * ── Why access is decided from the path ─────────────────────────────────────
 *
 * The dashboard has some 170 screens and over 200 server actions, and every one
 * of them already starts with `requireOrganizer()`. A role check that had to be
 * written into each would be forgotten in the one that mattered. So the guard
 * asks a single question — may this person open this screen — of the path a
 * page request was made to, and of the screens that import a server action
 * (`canRunAction`). The tree in `nav.ts` is the map of areas; a role is a set
 * of branches.
 *
 * ⚠️ Anything not named below belongs to owners alone. A new screen is closed
 * to every other role until somebody decides otherwise, which is the right way
 * round for a list like this to fail.
 */

export const TEAM_ROLES: readonly TeamRole[] = [
  'owner',
  'finance',
  'agenda',
  'sponsors',
  'sponsorManager',
  'checkin',
  'reviews',
  'trackOwner',
  'learn',
  'moderator',
];

/** The name an owner reads when ticking a box, and what the box opens. */
export const ROLE_LABELS: Record<TeamRole, { label: string; covers: string }> = {
  owner: { label: 'Owner', covers: 'Everything, including this screen' },
  finance: { label: 'Finance', covers: 'Tickets and Pay, except HubSpot' },
  agenda: { label: 'Agenda', covers: 'Content, except sponsors, exhibitors, the call for speakers and the Learn page, plus Session Chats' },
  sponsors: { label: 'Sponsors', covers: 'Sponsor and exhibitor screens' },
  // T523: the sponsor backend for whoever runs sponsorships (Poyao). Narrower
  // than `sponsors`: the Sponsor Center and nothing else, so no ticket setup,
  // no webpages and no exhibitor lead desks.
  sponsorManager: {
    label: 'Sponsor manager',
    // T551: onboarding links are named only while they exist.
    covers: SPONSOR_SELF_ONBOARDING
      ? 'The Sponsor Center: sponsors, onboarding links, tiers and sponsor messages, and nothing else'
      : 'The Sponsor Center: sponsors, tiers and sponsor messages, and nothing else',
  },
  checkin: { label: 'Check-in only', covers: 'Check-in & Checkout and nothing else' },
  // Was "Reviewer manager". The same role, renamed for the request of 2026-11-20 (T444):
  // the program chair sees and manages every track, and is the one who moves a
  // submission from one track to another.
  reviews: {
    label: 'Program chair',
    covers: 'Call For Speakers/Abstracts: every track, moving submissions between tracks, reviewers, dates and emails',
  },
  trackOwner: {
    label: 'Track owner',
    covers: 'Submissions and speakers in the tracks ticked below, and nothing else',
  },
  learn: { label: 'Learn page editor', covers: 'The KGC | Learn page editor and nothing else' },
  // T541: whoever watches the community board during the event. Posts,
  // replies, topics and reports, and nothing else.
  moderator: {
    label: 'Community moderator',
    covers:
      'The community board: hide and delete posts and replies, rename, pin, hide and delete topics, and reports. Session chats: hide, delete and mute',
  },
};

interface RoleRule {
  /** Path prefixes, in `nav.ts` form: no leading slash. */
  allow: string[];
  /** Branches inside an allowed prefix that belong to another role. */
  except?: string[];
  /** Where this role lands after sign-in. Must be inside `allow`. */
  home: string;
}

const SPONSOR_CENTER = 'content/sponsor-center';
const SPONSOR_BRANCHES = [SPONSOR_CENTER, 'content/exhibitor-center'];
const REVIEW_BRANCH = 'content/call-for-speakers-abstracts';
/**
 * The three call-for-papers screens a track owner opens (T444). Not the call
 * setup, the form, the reviewers or Dates and emails: those act on the whole
 * call, every track at once. What is on these three is cut down to the
 * person's own tracks by `cfpScope()` below, on the page and in every action.
 */
export const TRACK_OWNER_SCREENS = [
  `${REVIEW_BRANCH}/submissions`,
  `${REVIEW_BRANCH}/review`,
  `${REVIEW_BRANCH}/speakers`,
] as const;
/** The KGC | Learn page editor. Not Whova's, and not agenda's either (T309). */
const LEARN_BRANCH = 'content/learn-page';
/** Tickets › HubSpot holds a key to the whole CRM: owners only, though it sits under Tickets (T333). */
const HUBSPOT_BRANCH = 'tickets/hubspot-connection-guide';
/** Moderating the live session chats (T555): the agenda team and the community moderator, beside owners. */
const SESSION_CHATS = 'tools/moderator-tools/session-chats';
/** Under Community, but it names every attendee, the hidden ones too (T564). */
const MATCHMAKING = 'engagement/community/attendee-matchmaking';

const RULES: Record<Exclude<TeamRole, 'owner'>, RoleRule> = {
  finance: {
    allow: ['tickets', 'pay'],
    except: [HUBSPOT_BRANCH],
    home: 'tickets/orders-and-transactions/attendee-orders',
  },
  agenda: {
    allow: ['content', SESSION_CHATS],
    except: [...SPONSOR_BRANCHES, REVIEW_BRANCH, LEARN_BRANCH],
    home: 'content/agenda-center/session-manager',
  },
  sponsors: {
    allow: [
      ...SPONSOR_BRANCHES,
      'marketing/event-webpages/sponsor-webpage',
      'marketing/event-webpages/exhibitor-webpage',
      'tickets/exhibitor-ticket-setup',
      'tickets/sponsor-ticket-setup',
    ],
    home: 'content/sponsor-center/sponsor-manager',
  },
  sponsorManager: {
    allow: [SPONSOR_CENTER],
    home: `${SPONSOR_CENTER}/sponsor-manager`,
  },
  checkin: {
    allow: ['attendees/check-in-and-checkout'],
    home: 'attendees/check-in-and-checkout/check-in',
  },
  reviews: {
    allow: [REVIEW_BRANCH],
    home: REVIEW_BRANCH,
  },
  learn: {
    allow: [LEARN_BRANCH],
    home: LEARN_BRANCH,
  },
  moderator: {
    allow: ['tools/moderator-tools/community-board', 'engagement/community', SESSION_CHATS],
    // Matchmaking lists attendees by name, including people who hid themselves
    // from the directory: not a moderator's business (T546, T568).
    except: [MATCHMAKING],
    home: 'tools/moderator-tools/community-board',
  },
  trackOwner: {
    allow: [...TRACK_OWNER_SCREENS],
    home: `${REVIEW_BRANCH}/submissions`,
  },
};

/** Where an owner lands, and where sign-in always went before roles existed. */
const OWNER_HOME = 'content/basics';

/**
 * When a member holds several roles, the first of these they hold picks the
 * landing screen. Check-in is last on purpose: somebody who is *also* on the
 * desk should land on their main job, and somebody who is only on the desk has
 * no other entry to land on.
 */
const HOME_ORDER: Exclude<TeamRole, 'owner'>[] = [
  'finance',
  'agenda',
  'sponsors',
  'sponsorManager',
  'reviews',
  'trackOwner',
  'learn',
  'moderator',
  'checkin',
];

/** Keeps only real role names, once each, in `TEAM_ROLES` order. */
export function parseRoles(raw: unknown): TeamRole[] {
  const given = Array.isArray(raw) ? raw.map(String) : [];
  return TEAM_ROLES.filter((r) => given.includes(r));
}

/** `/tickets/orders/?x=1` and `tickets/orders` are the same screen. */
export function normalisePath(path: string): string {
  return path.split(/[?#]/)[0].replace(/^\/+|\/+$/g, '');
}

function within(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

/**
 * May somebody holding `roles` open `path`?
 *
 * A section header such as `attendees` is not opened by holding one screen
 * beneath it: its index lists every sibling, and the point of a check-in-only
 * account is that it does not learn what else exists.
 */
export function canOpen(roles: readonly TeamRole[], path: string): boolean {
  if (roles.includes('owner')) return true;
  const p = normalisePath(path);
  return roles.some((role) => {
    const rule = RULES[role as Exclude<TeamRole, 'owner'>];
    if (!rule) return false;
    if (!rule.allow.some((prefix) => within(p, prefix))) return false;
    return !(rule.except ?? []).some((prefix) => within(p, prefix));
  });
}

/**
 * The screen behind one of Next's page bundle names:
 * `app/(dash)/tickets/orders/[id]/page` is `tickets/orders/[id]`. Route groups
 * are not part of a URL, and a dynamic segment stays as written, which is
 * harmless because access is decided by prefix.
 */
export function screenOfBundle(bundle: string): string {
  return bundle
    .split('/')
    .filter((part, i, all) => {
      if (i === 0 && part === 'app') return false;
      if (i === all.length - 1 && (part === 'page' || part === 'route')) return false;
      return !/^\(.*\)$/.test(part);
    })
    .join('/');
}

/**
 * May somebody holding `roles` run a server action that `bundles` import?
 *
 * A server action is addressed by an id, not by a URL: it can be posted at any
 * screen and Next will find it and run it. So the path a request was made to
 * says nothing about which action it carries, and a check-in account could post
 * the refund action's id at the check-in screen. What cannot be forged is which
 * screens import the action, and the rule is that one of them has to be a
 * screen these roles can open — the same set of buttons they could have
 * pressed honestly. No known screens means no.
 */
export function canRunAction(roles: readonly TeamRole[], bundles: readonly string[]): boolean {
  if (roles.includes('owner')) return true;
  return bundles.some((b) => canOpen(roles, screenOfBundle(b)));
}

/** The screen to land on after sign-in, with its leading slash. */
export function homeFor(roles: readonly TeamRole[]): string {
  if (roles.includes('owner')) return `/${OWNER_HOME}`;
  const first = HOME_ORDER.find((r) => roles.includes(r));
  // No role at all opens nothing. `/login` rather than a dashboard path, so a
  // caller that redirects here cannot loop.
  return first ? `/${RULES[first].home}` : '/login';
}

/**
 * CSV downloads live at `/export/{kind}`, outside the nav tree, so they are
 * mapped onto the role that owns the screen each one is downloaded from.
 * A kind not listed here is an owner's.
 */
const EXPORT_ROLE: Record<string, Exclude<TeamRole, 'owner'>> = {
  orders: 'finance',
  'merch-sold': 'finance',
  speakers: 'agenda',
  sessions: 'agenda',
  sponsors: 'sponsors',
  'sponsor-report': 'sponsors',
  // T563: one sponsor's scanned leads, downloaded from that sponsor's page.
  'sponsor-leads': 'sponsors',
  'checked-in': 'checkin',
  'cfp-submissions': 'reviews',
};

/** Exports a second role may also download, because the screen they come from is in its area too. */
const EXPORT_ALSO: Record<string, Exclude<TeamRole, 'owner'>> = {
  sponsors: 'sponsorManager',
  'sponsor-report': 'sponsorManager',
  'sponsor-leads': 'sponsorManager',
};

export function canExport(roles: readonly TeamRole[], kind: string): boolean {
  if (roles.includes('owner')) return true;
  const role = EXPORT_ROLE[kind];
  const also = EXPORT_ALSO[kind];
  return (Boolean(role) && roles.includes(role)) || (Boolean(also) && roles.includes(also));
}

// ---------------------------------------------------------------------------
// Track owners (T444, T446)
// ---------------------------------------------------------------------------

/**
 * What a track owner is given: scope keys (T446).
 *
 * The live call does not ask for a track. What its organizers call the tracks
 * (talks and keynotes, HCLS, posters, demos) are its session types, so a key
 * is either `type:<sessionType>` (`type:hcls`) or `track:<tracks id>` for a
 * call that does ask for a track. A submission is in scope when its session
 * type or its track matches any key.
 */
export type CfpScope = ReadonlySet<string> | null;

export const typeKey = (sessionType: string) => `type:${sessionType}`;
export const trackKey = (trackId: string) => `track:${trackId}`;

/** `{ kind, id }` for a well-formed key, else null. */
export function splitScopeKey(key: string): { kind: 'type' | 'track'; id: string } | null {
  const m = /^(type|track):([A-Za-z0-9_-]{1,128})$/.exec(key);
  if (!m) return null;
  if (m[1] === 'type' && !(CALL_SESSION_TYPES as readonly string[]).includes(m[2])) return null;
  return { kind: m[1] as 'type' | 'track', id: m[2] };
}

/** Well-formed keys from a form or a document, once each. Checked against the event by the caller. */
export function parseScopeKeys(raw: unknown): string[] {
  const given = Array.isArray(raw) ? raw.map(String) : [];
  return [...new Set(given.map((k) => k.trim()).filter((k) => splitScopeKey(k) !== null))];
}

/**
 * Which part of the call for papers somebody may see and act on.
 *
 * `null` means all of it: an owner, or the program chair (`reviews`). A set of
 * scope keys means only what matches them, and an empty set means nothing.
 * Someone who is a track owner *and* the program chair is the program chair,
 * since that role already covers everything.
 *
 * The path rules decide which screens open; this decides which submissions
 * are on them. A submission that matches no key (no session type, an "Other"
 * topic on a call that asks for a track) is seen only by the program chair
 * and owners.
 */
export function cfpScope(roles: readonly TeamRole[], keys: readonly string[] | undefined): CfpScope {
  if (roles.includes('owner') || roles.includes('reviews')) return null;
  if (!roles.includes('trackOwner')) return new Set();
  return new Set(parseScopeKeys(keys ?? []));
}

/** The keys a submission answers to. */
export function keysOf(sub: { trackId?: string | null; sessionType?: string | null }): string[] {
  return [
    ...(sub.sessionType ? [typeKey(sub.sessionType)] : []),
    ...(sub.trackId ? [trackKey(sub.trackId)] : []),
  ];
}

/** May this scope see this submission? */
export function inCfpScope(
  scope: CfpScope,
  sub: { trackId?: string | null; sessionType?: string | null } | null | undefined,
): boolean {
  if (scope === null) return true;
  if (!sub) return false;
  return keysOf(sub).some((k) => scope.has(k));
}

/**
 * The session types to offer as a filter (T609): the call's own types, cut to
 * the ones this scope can find something under.
 *
 * A `type:` key names its type outright. A `track:` key says nothing about
 * type, so for those the types are read off `visible`, the submissions already
 * cut down by `inCfpScope()`. Everyone with the whole call gets every type.
 * Also what a `?type=` is checked against, so a type outside the scope is
 * ignored like any other unknown value.
 */
export function typesInScope<T extends string>(
  scope: CfpScope,
  types: readonly T[],
  visible: readonly { sessionType?: string | null }[],
): T[] {
  if (scope === null) return [...types];
  const seen = new Set(visible.map((s) => s.sessionType));
  return types.filter((t) => scope.has(typeKey(t)) || seen.has(t));
}

/** Does a submission match one chosen key (the Speakers screen's filter, the email to a track)? */
export function matchesKey(sub: { trackId?: string | null; sessionType?: string | null }, key: string): boolean {
  return keysOf(sub).includes(key);
}

/** Moving a submission to another track is the program chair's, and the owners' (T444). */
export function canMoveTrack(roles: readonly TeamRole[]): boolean {
  return roles.includes('owner') || roles.includes('reviews');
}

/**
 * Whether the masthead's ticket and attendee counts are shown. A track owner
 * has no business with ticketing or attendees, so somebody holding only that
 * role sees none of it, not even the totals.
 */
export function seesEventStats(roles: readonly TeamRole[]): boolean {
  // The sponsor manager (T523) is in the same position: the sponsor area only.
  return roles.some((r) => r !== 'trackOwner' && r !== 'sponsorManager');
}

/**
 * A plain Firestore document id: letters, digits, `_` and `-`, 1 to 128 long.
 * An empty id, or one with a slash or an encoding in it, would address some
 * other document (`gB1/identity/author` is the author's identity doc), so it
 * is refused before anything is read.
 */
export function isDocId(id: unknown): id is string {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id);
}

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

/** A random value for `sessionEpoch`; a new one ends every older session. */
export function newNonce(): string {
  return randomBytes(24).toString('base64url');
}

/** Does the token from an invitation link match the stored one? Constant time. */
export function sameToken(stored: string | undefined, given: string): boolean {
  if (!stored || !given) return false;
  const a = Buffer.from(stored);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** `team_` + sha256 of the address, so one person is one document. */
export function memberIdFor(email: string): string {
  return `team_${createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 32)}`;
}

/** Deliberately loose. The real test of an address is whether the invitation arrives. */
export function looksLikeEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
}

/** One working day at a registration desk. */
export const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
/**
 * The door crew signs in at 7:00 and is still scanning late arrivals for the
 * evening reception. Eight hours logged them out mid-afternoon, and signing
 * back in needs an emailed code on the door device (T259 #13).
 */
export const CHECKIN_SESSION_TTL_MS = 14 * 60 * 60 * 1000;

/** How long a dashboard session lasts for somebody holding these roles. */
export function sessionTtlMs(roles: readonly TeamRole[]): number {
  return roles.includes('checkin') ? CHECKIN_SESSION_TTL_MS : SESSION_TTL_MS;
}

