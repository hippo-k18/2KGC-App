/**
 * LinkedIn and X links on a profile (T509).
 *
 * A person types whatever they have to hand: a full URL copied from the
 * browser (`https://uk.linkedin.com/in/ana-ruiz/?trk=...`), a URL without a
 * scheme, an `@handle`, or a bare slug. Each is turned into ONE canonical form
 * before it is stored, and the canonical form is the only one the rules
 * accept:
 *
 *   https://www.linkedin.com/in/<slug>
 *   https://x.com/<handle>
 *
 * Both are rendered as tappable buttons on every attendee's phone, so the
 * stored value must never be a URL the writer chose freely. The host is fixed
 * by the pattern, which the rules apply with `matches()` (a full match), so
 * userinfo tricks (`https://linkedin.com@evil.example`), lookalike hosts
 * (`linkedin.com.evil.example`) and other schemes (`javascript:`, `data:`)
 * cannot be stored by any client.
 *
 * Parsing is done by hand rather than with `URL`: React Native's `URL` is a
 * partial implementation, and the accepted shapes are narrow enough that a
 * small parser is easier to reason about than a general one.
 *
 * `firestore.rules` holds the same two patterns (pinned by test).
 */

/** The longest stored URL either pattern can produce, and the rules' size bound. */
export const SOCIAL_URL_MAX = 330;

/**
 * The longest input the parser will look at, not counting a link's query and
 * fragment: LinkedIn's own tracking parameters can run past any sane bound.
 */
export const SOCIAL_INPUT_MAX = 400;

/**
 * Canonical LinkedIn profile URL. A slug is 3 to 100 characters: ASCII
 * letters, digits, `-` and `_`, or a percent-encoded byte (LinkedIn allows
 * non-ASCII letters, which travel encoded). No backslashes, so the source is
 * the same string in JS and in the rules' RE2.
 */
export const LINKEDIN_URL_SOURCE =
  '^https://www[.]linkedin[.]com/in/(?:[A-Za-z0-9_-]|%[0-9A-F]{2}){3,100}$';

/** Canonical X profile URL: a handle of 1 to 15 letters, digits or `_`. */
export const X_URL_SOURCE = '^https://x[.]com/[A-Za-z0-9_]{1,15}$';

export const LINKEDIN_URL_PATTERN = new RegExp(LINKEDIN_URL_SOURCE);
export const X_URL_PATTERN = new RegExp(X_URL_SOURCE);

/** What `users/{uid}.social` and `directory/{uid}.social` hold. */
export interface ProfileSocial {
  linkedin?: string;
  x?: string;
}

export type SocialParse = { ok: true; value: string | null } | { ok: false; error: string };

export const LINKEDIN_ERROR = 'Enter your LinkedIn profile link, like linkedin.com/in/your-name.';
export const LINKEDIN_COMPANY_ERROR =
  'That is not a personal profile. Use the link from your own profile, like linkedin.com/in/your-name.';
export const X_ERROR = 'Enter your X handle, like @yourname, or a link to your X profile.';

const LINKEDIN_HOST = /^(?:(?:www|[a-z]{1,3})[.])?linkedin[.]com$/;
const X_HOST = /^(?:(?:www|mobile)[.])?(?:x|twitter)[.]com$/;

/** Paths on x.com that are pages, not people. */
const X_RESERVED = new Set([
  'home', 'explore', 'search', 'i', 'intent', 'share', 'settings', 'messages',
  'notifications', 'hashtag', 'login', 'logout', 'signup', 'tos', 'privacy',
  'compose', 'about', 'help', 'jobs', 'download',
]);

// Whitespace and control characters, including zero-width and bidi controls.
// eslint-disable-next-line no-control-regex
const INVISIBLE = /[\s\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁤﻿]/;

/**
 * The most of any input the parser reads (T615). Far past any link a person
 * pastes, query included, and it is cut before any other work, so the cost of
 * parsing is bounded whatever the input is.
 */
export const SOCIAL_RAW_MAX = 2048;

// One character of the invisible set, tested on its own: no backtracking.
// eslint-disable-next-line no-control-regex
const INVISIBLE_CHAR = /^[\s\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]$/;

/**
 * Cut the input to `SOCIAL_RAW_MAX`, then trim what a copied link often brings
 * along at either end: invisible characters, `<` in front, `>` `,` `;` behind.
 * A plain loop, so it stays linear on any input; the regex it replaced was
 * quadratic on a long run of trailing junk (T615).
 */
function trimEdges(input: string): string {
  const s = input.length > SOCIAL_RAW_MAX ? input.slice(0, SOCIAL_RAW_MAX) : input;
  let start = 0;
  let end = s.length;
  while (start < end && (s[start] === '<' || INVISIBLE_CHAR.test(s[start]))) start++;
  while (end > start && ('>,;'.includes(s[end - 1]) || INVISIBLE_CHAR.test(s[end - 1]))) end--;
  return s.slice(start, end);
}

/** A path made only of plain segments: no dots, encoding or anything that climbs. */
const PLAIN_TAIL = /^(?:\/[A-Za-z0-9_-]+)*\/?$/;

const SCHEME = /^([a-z][a-z0-9+.-]*):/i;

interface Parts {
  host: string;
  path: string;
}

/**
 * Split a typed link into host and path. `null` means "not a link we take":
 * a scheme other than http(s), userinfo, a port, or nothing that looks like
 * a host. Query and fragment are dropped.
 */
function splitUrl(s: string): Parts | null {
  let rest = s;
  const scheme = SCHEME.exec(rest);
  if (scheme) {
    const name = scheme[1].toLowerCase();
    if (name !== 'http' && name !== 'https') return null;
    if (!rest.slice(scheme[0].length).startsWith('//')) return null;
    rest = rest.slice(scheme[0].length + 2);
  }
  const end = rest.search(/[/?#]/);
  const authority = end === -1 ? rest : rest.slice(0, end);
  const after = end === -1 ? '' : rest.slice(end);
  // Userinfo (`a@b`), a port, or an empty host: none is ever a profile link.
  if (!authority || /[@:\\]/.test(authority)) return null;
  const path = after.split(/[?#]/)[0];
  return { host: authority.toLowerCase(), path };
}

function looksLikeUrl(s: string): boolean {
  return SCHEME.test(s) || s.includes('/') || s.includes('.');
}

/** A LinkedIn slug as typed (possibly encoded), in canonical encoded form, or null. */
function canonicalSlug(raw: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  // Letters (any script), digits, `-` and `_`. Nothing that could change the
  // path, and no invisible or bidi characters.
  if (!/^[\p{L}\p{M}\p{N}_-]+$/u.test(decoded)) return null;
  const encoded = encodeURIComponent(decoded).replace(/%[0-9a-f]{2}/gi, (m) => m.toUpperCase());
  const url = `https://www.linkedin.com/in/${encoded}`;
  return isLinkedInUrl(url) ? url : null;
}

/**
 * Parse what someone typed into the LinkedIn field. Empty input is a valid
 * "no link" (`value: null`), which the caller writes as a delete.
 */
export function parseLinkedIn(input: unknown): SocialParse {
  if (typeof input !== 'string') return { ok: false, error: LINKEDIN_ERROR };
  const s = trimEdges(input).split(/[?#]/)[0];
  // Past the cut is never "no link": nothing that long is empty by accident.
  if (!s) return input.length > SOCIAL_RAW_MAX || input.trim() ? { ok: false, error: LINKEDIN_ERROR } : { ok: true, value: null };
  if (s.length > SOCIAL_INPUT_MAX || INVISIBLE.test(s)) return { ok: false, error: LINKEDIN_ERROR };

  if (!looksLikeUrl(s)) {
    const slug = canonicalSlug(s.replace(/^@/, ''));
    return slug ? { ok: true, value: slug } : { ok: false, error: LINKEDIN_ERROR };
  }

  const parts = splitUrl(s);
  if (!parts || !LINKEDIN_HOST.test(parts.host)) return { ok: false, error: LINKEDIN_ERROR };
  // A page under the profile (`/details/experience`, `/recent-activity`, a
  // language) is still that person: the profile is what gets stored (T611).
  // `/mwlite` is what LinkedIn's mobile site puts in front.
  const m = /^(?:\/mwlite)?\/in\/([^/]+)(\/.*)?$/i.exec(parts.path);
  if (!m || !PLAIN_TAIL.test(m[2] ?? '')) {
    if (/^\/(company|school|showcase|groups|pub|feed|posts|jobs)(\/|$)/i.test(parts.path)) {
      return { ok: false, error: LINKEDIN_COMPANY_ERROR };
    }
    return { ok: false, error: LINKEDIN_ERROR };
  }
  const slug = canonicalSlug(m[1]);
  return slug ? { ok: true, value: slug } : { ok: false, error: LINKEDIN_ERROR };
}

/**
 * Parse what someone typed into the X field: `@handle`, `handle`, or an
 * x.com / twitter.com profile link. Empty input is a valid "no link".
 */
export function parseX(input: unknown): SocialParse {
  if (typeof input !== 'string') return { ok: false, error: X_ERROR };
  const s = (input.length > SOCIAL_RAW_MAX ? input.slice(0, SOCIAL_RAW_MAX) : input).trim();
  if (!s) return input.length > SOCIAL_RAW_MAX ? { ok: false, error: X_ERROR } : { ok: true, value: null };
  if (s.length > SOCIAL_INPUT_MAX || INVISIBLE.test(s)) return { ok: false, error: X_ERROR };

  let handle: string;
  if (looksLikeUrl(s)) {
    const parts = splitUrl(s);
    if (!parts || !X_HOST.test(parts.host)) return { ok: false, error: X_ERROR };
    const m = /^\/@?([^/]+)\/?$/.exec(parts.path);
    if (!m) return { ok: false, error: X_ERROR };
    handle = m[1];
  } else {
    handle = s.replace(/^@/, '');
  }
  if (X_RESERVED.has(handle.toLowerCase())) return { ok: false, error: X_ERROR };
  const url = `https://x.com/${handle}`;
  return isXUrl(url) ? { ok: true, value: url } : { ok: false, error: X_ERROR };
}

/** A stored LinkedIn value in canonical form, exactly as the rules require. */
export function isLinkedInUrl(v: unknown): v is string {
  return typeof v === 'string' && v.length <= SOCIAL_URL_MAX && LINKEDIN_URL_PATTERN.test(v);
}

/** A stored X value in canonical form, exactly as the rules require. */
export function isXUrl(v: unknown): v is string {
  return typeof v === 'string' && v.length <= SOCIAL_URL_MAX && X_URL_PATTERN.test(v);
}

/**
 * A LinkedIn page that is not a profile: a company, a school, a showcase page
 * or an old `/pub/` address, rebuilt on LinkedIn's own host from plain path
 * segments. Never stored; only for showing a link an organizer saved.
 */
function linkedInPageUrl(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const parts = splitUrl(trimEdges(v).split(/[?#]/)[0]);
  if (!parts || parts.path.length > SOCIAL_INPUT_MAX || !LINKEDIN_HOST.test(parts.host)) return null;
  if (!/^\/(company|school|showcase|pub)\/[A-Za-z0-9_-]/i.test(parts.path) || !PLAIN_TAIL.test(parts.path)) return null;
  return `https://www.linkedin.com${parts.path.replace(/\/$/, '')}`;
}

/**
 * The URL to open for a stored LinkedIn value, or null when it is not one.
 * Accepts anything `parseLinkedIn` accepts, so a speaker link an organizer
 * pasted as `https://linkedin.com/in/x/` still opens, as the canonical form.
 * A company page or an old `/pub/` link on a speaker opens too (T611): the
 * dashboard saves it and the website shows it, and the app hid it in silence.
 * Attendees cannot store one; `parseLinkedIn` and the rules refuse it.
 */
export function safeLinkedInUrl(v: unknown): string | null {
  const r = parseLinkedIn(v);
  return r.ok ? r.value : linkedInPageUrl(v);
}

/** The URL to open for a stored X value, or null when it is not one. */
export function safeXUrl(v: unknown): string | null {
  const r = parseX(v);
  return r.ok ? r.value : null;
}

/**
 * The `social` map to publish on `directory/{uid}`: only the valid canonical
 * links, or undefined when there are none (the listing then has no `social`
 * key at all, which the rules accept).
 */
export function publicSocial(social: unknown): ProfileSocial | undefined {
  if (!social || typeof social !== 'object') return undefined;
  const s = social as Record<string, unknown>;
  const out: ProfileSocial = {};
  if (isLinkedInUrl(s.linkedin)) out.linkedin = s.linkedin;
  if (isXUrl(s.x)) out.x = s.x;
  return out.linkedin || out.x ? out : undefined;
}
