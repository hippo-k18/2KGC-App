import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { BadgeSize } from '@kgc/shared';

/**
 * The pure half of the attendee-facing kiosk (T535). No Firestore, no cookies,
 * no environment, so `kiosk-core.test.ts` can pin every rule here.
 *
 * ── What the kiosk may say about a person ───────────────────────────────────
 *
 * A kiosk screen faces a queue, and anybody can walk up and type. So a name
 * search answers with the least that still lets somebody recognise themselves:
 * a first name, a last initial and a company ("Ada N., Graphwise"). Never an
 * email address, never a registration id, never a ticket type, and never more
 * than `MAX_RESULTS` rows. A query that matches more than that returns no
 * names at all and asks for more letters, so sweeping three-letter prefixes
 * gives an attacker very little.
 *
 * The row comes back with an opaque `handle`, not the registration id. A
 * registration id is `reg_` + sha256(email), so handing it to the kiosk would
 * let anybody holding a list of addresses test them offline against a name,
 * with no rate limit at all. The handle is the id encrypted (AES-GCM) with a
 * key only the server holds, bound to one kiosk and valid for ten minutes.
 *
 * ── The second factor is the email address ──────────────────────────────────
 *
 * Tapping a name is not enough to be checked in as that person. They then type
 * the email address their ticket was issued to (or one of its alternates),
 * compared in full. Why this and not the two alternatives the brief offered:
 *
 *  - **The email's domain** is guessable, and the screen has just shown the
 *    company: "Ada N., Graphwise" makes `graphwise.com` the first guess.
 *    The full address contains the domain, so it is strictly stronger.
 *  - **The last 4 of an order or ticket code** would be stronger still, but no
 *    attendee holds one. The confirmation email has carried no code since
 *    2026-09-26 (owner's decision), the order page shows none, and the app's
 *    badge shows only the QR. A factor nobody can produce at the door sends
 *    everybody to the desk.
 *
 * It is the same thing Whova's own kiosk asks for: the email you registered
 * with. What makes it hold up is around it, not in it: three wrong addresses
 * for one person and that person can only be checked in at the desk; search is
 * capped per kiosk per minute, hour and day; and a stolen check-in is detected
 * rather than silent, because the real person's arrival then shows "already
 * checked in at <time> at Kiosk 1", which is the same accepted threat as a
 * photographed badge QR.
 */

/** Fewer letters than this match too many people to be worth answering. */
export const MIN_QUERY = 3;
/** The most names one search shows. More matches than this shows none. */
export const MAX_RESULTS = 6;
/** Wrong email addresses for one person before only the desk can check them in. */
export const MAX_CONFIRM_FAILURES = 3;
/** How long a search result's handle stays valid. */
export const HANDLE_TTL_MS = 10 * 60 * 1000;
/** Wrong PINs before the exit locks. */
export const MAX_PIN_FAILURES = 5;
/** How long the exit stays locked after that. The kiosk keeps working meanwhile. */
export const PIN_LOCK_MS = 15 * 60 * 1000;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * Name searches one kiosk may make. A person typing their name sends one or
 * two (the search waits for a pause in typing), so 30 a minute is a queue
 * moving fast; the day cap is what bounds a patient sweep of the list.
 */
export const SEARCH_CAPS = [
  { max: 30, windowMs: MINUTE },
  { max: 600, windowMs: HOUR },
  { max: 3000, windowMs: DAY },
];
/**
 * Wrong email addresses one kiosk may take, across everybody. The day cap
 * bounds how many people one kiosk can lock out (3 wrong each) in a day: at
 * most 33. Once any of these is full, name search pauses on that kiosk and
 * points to the desk; scanning still works (T538).
 */
export const CONFIRM_FAILURE_CAPS = [
  { max: 10, windowMs: MINUTE },
  { max: 60, windowMs: HOUR },
  { max: 100, windowMs: DAY },
];

/** The kiosk cookie: a kiosk id and a random key, never a session (see `KioskCookie`). */
export const KIOSK_COOKIE = 'kgc_kiosk';
/** Where the kiosk lives. The middleware sends every other path here while the cookie is set. */
export const KIOSK_PATH = '/attendees/check-in-and-checkout/kiosk-check-in/station';
/** A kiosk's id on `checkIns.stationId` and in `checkInStations`. */
export const kioskDeviceId = (stationId: string) => `kiosk_${stationId}`;

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/** Lower case, accents off, punctuation to spaces. "Zoë O'Brien" → "zoe o brien". */
export function fold(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9@.+_-]+/g, ' ')
    .trim();
}

/** "Ada Nakamura" → { first: "Ada", initial: "N" }. One word is a first name only. */
export function nameParts(name: string): { first: string; initial: string } {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0] ?? '';
  // The initial is the first letter of the last word that has one, taken by
  // code point, so "Zoë O'Brien 🎉" is "Zoë O." and never half an emoji.
  let initial = '';
  for (let i = words.length - 1; i > 0 && !initial; i--) {
    initial = Array.from(words[i]).find((c) => /\p{L}/u.test(c)) ?? '';
  }
  return { first, initial: initial.toLocaleUpperCase() };
}

/** "Ada N." — what the kiosk shows for a person. */
export function displayName(name: string): string {
  const { first, initial } = nameParts(name);
  return initial ? `${first} ${initial}.` : first;
}

/** "Ada" — the greeting on the success screen. */
export function firstName(name: string): string {
  return nameParts(name).first;
}

/**
 * Does this query name this person? Every word typed must be the start of one
 * of the person's name words, so "ada nak" finds Ada Nakamura and "kam" does
 * not: a prefix match, not a substring one, which is how people type their own
 * name and which makes three-letter sweeps much less productive.
 */
export function nameMatches(name: string, query: string): boolean {
  const words = fold(name).split(' ').filter(Boolean);
  const typed = fold(query).split(' ').filter(Boolean);
  if (typed.length === 0) return false;
  return typed.every((t) => words.some((w) => w.startsWith(t)));
}

/** Is this query an email address rather than a name? */
export function looksLikeEmail(query: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(query.trim());
}

/** The query is long enough to search on. Counted without spaces. */
export function queryLongEnough(query: string): boolean {
  return fold(query).replace(/\s+/g, '').length >= MIN_QUERY;
}

export interface SearchablePerson {
  registrationId: string;
  name: string;
  company?: string;
  email: string;
  altEmails?: string[];
  status: string;
  demo?: boolean;
}

export interface KioskMatch {
  registrationId: string;
  display: string;
  company?: string;
}

export type KioskSearchOutcome =
  | { kind: 'short' }
  | { kind: 'none' }
  | { kind: 'many' }
  | { kind: 'found'; matches: KioskMatch[] };

/**
 * The people a query finds, already cut down to what the kiosk may show.
 *
 * Only active tickets: a cancelled or transferred one belongs at the desk, and
 * listing it would only lead to a refusal. The shared demo account is not a
 * person coming to the event. An email query matches the whole address only
 * (the ticket's own or an alternate), never a prefix of one.
 */
export function searchPeople(people: SearchablePerson[], query: string): KioskSearchOutcome {
  if (!queryLongEnough(query)) return { kind: 'short' };
  const live = people.filter((p) => p.status === 'active' && !p.demo);
  const byEmail = looksLikeEmail(query);
  const hits = live.filter((p) => (byEmail ? emailMatches(p, query) : nameMatches(p.name, query)));
  if (hits.length === 0) return { kind: 'none' };
  if (hits.length > MAX_RESULTS) return { kind: 'many' };
  return {
    kind: 'found',
    matches: hits
      .map((p) => ({ registrationId: p.registrationId, display: displayName(p.name), company: p.company?.trim() || undefined }))
      .sort((a, b) => a.display.localeCompare(b.display) || (a.company ?? '').localeCompare(b.company ?? '')),
  };
}

/** The email they typed is the ticket's own, or one of its alternates. Case and spaces do not matter. */
export function emailMatches(person: Pick<SearchablePerson, 'email' | 'altEmails'>, typed: string): boolean {
  const want = typed.trim().toLowerCase();
  if (!want) return false;
  const digest = (s: string) => createHash('sha256').update(s.trim().toLowerCase()).digest();
  const a = digest(want);
  // Every address is compared, so the time taken does not say which one matched.
  let ok = false;
  for (const e of [person.email, ...(person.altEmails ?? [])]) {
    if (e && timingSafeEqual(a, digest(e))) ok = true;
  }
  return ok;
}

// ---------------------------------------------------------------------------
// Handles: a search row the kiosk can tap, without the registration id
// ---------------------------------------------------------------------------

function key(secret: string, purpose: string): Buffer {
  return createHash('sha256').update(`${purpose}\u0000${secret}`).digest();
}

/** The registration id, sealed to one kiosk for `HANDLE_TTL_MS`. */
export function sealHandle(secret: string, registrationId: string, stationId: string, now: number): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(secret, 'kiosk-handle'), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify({ r: registrationId, s: stationId, e: now + HANDLE_TTL_MS })), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

/** The registration id in a handle, or null when it is forged, expired or from another kiosk. */
export function openHandle(secret: string, handle: string, stationId: string, now: number): string | null {
  try {
    const raw = Buffer.from(handle, 'base64url');
    if (raw.length < 29) return null;
    const decipher = createDecipheriv('aes-256-gcm', key(secret, 'kiosk-handle'), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    const plain = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString();
    const v = JSON.parse(plain) as { r?: string; s?: string; e?: number };
    if (!v.r || v.s !== stationId || typeof v.e !== 'number' || v.e < now) return null;
    return v.r;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// The PIN
// ---------------------------------------------------------------------------

/** Four to eight digits. */
export function validPin(pin: string): boolean {
  return /^\d{4,8}$/.test(pin);
}

export function hashPin(pin: string, salt = randomBytes(16).toString('hex')): { hash: string; salt: string } {
  return { hash: scryptSync(pin, salt, 32).toString('hex'), salt };
}

export function pinMatches(pin: string, hash: string, salt: string): boolean {
  if (!validPin(pin) || !hash || !salt) return false;
  const a = scryptSync(pin, salt, 32);
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface PinState {
  pinFailures: number;
  /** Milliseconds, or null. */
  lockedUntil: number | null;
}

export type PinVerdict = { ok: true } | { ok: false; locked: boolean; next: PinState; left: number };

/**
 * One try at the exit. A locked exit refuses even the right PIN until the lock
 * ends: otherwise the lock would only slow the guesses that happened to be wrong.
 */
export function judgePin(state: PinState, correct: boolean, now: number): PinVerdict & { next?: PinState } {
  if (state.lockedUntil && state.lockedUntil > now) {
    return { ok: false, locked: true, next: state, left: 0 };
  }
  if (correct) return { ok: true, next: { pinFailures: 0, lockedUntil: null } };
  const failures = (state.lockedUntil && state.lockedUntil <= now ? 0 : state.pinFailures) + 1;
  if (failures >= MAX_PIN_FAILURES) {
    return { ok: false, locked: true, next: { pinFailures: 0, lockedUntil: now + PIN_LOCK_MS }, left: 0 };
  }
  return { ok: false, locked: false, next: { pinFailures: failures, lockedUntil: null }, left: MAX_PIN_FAILURES - failures };
}

// ---------------------------------------------------------------------------
// The kiosk cookie
// ---------------------------------------------------------------------------

/**
 * What the kiosk cookie carries: which kiosk this browser is, and a random
 * key. Never the organizer's session (T538 gate): a signed cookie is readable,
 * so anybody at the kiosk with DevTools could have lifted a session from it
 * and opened the dashboard without the PIN.
 *
 * The session itself stays on the server. `enterKiosk()` seals it with
 * `sealSession()` under a key made from the server secret AND this cookie's
 * key, and stores the sealed bytes on the server-only `kioskStations` doc. So:
 *
 *  - the cookie alone is a kiosk id and 32 random bytes: it opens the kiosk's
 *    four actions and nothing else;
 *  - the Firestore doc alone cannot be opened without the cookie;
 *  - the PIN is what gets the session back: `tryPin()` hands the sealed bytes
 *    out of the same transaction that checks it, and removes them.
 *
 * Moving the session out of the session cookie is still the lock: with no
 * session cookie, every dashboard page and action finds nobody signed in.
 */
export interface KioskCookie {
  stationId: string;
  /** 32 random bytes, base64url. Half of the key to the held session. */
  key: string;
}

/** A fresh key for one kiosk start. */
export function newKioskKey(): string {
  return randomBytes(32).toString('base64url');
}

function mac(secret: string, payload: string): string {
  return createHmac('sha256', key(secret, 'kiosk-cookie')).update(payload).digest('base64url');
}

export function encodeKioskCookie(secret: string, value: KioskCookie): string {
  const payload = Buffer.from(JSON.stringify({ stationId: value.stationId, key: value.key })).toString('base64url');
  return `${payload}.${mac(secret, payload)}`;
}

export function decodeKioskCookie(secret: string, token: string | undefined): KioskCookie | null {
  if (!token) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const a = Buffer.from(sig);
  const b = Buffer.from(mac(secret, payload));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const v = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Partial<KioskCookie>;
    if (typeof v.stationId !== 'string' || !v.stationId || typeof v.key !== 'string' || v.key.length < 40) return null;
    return { stationId: v.stationId, key: v.key };
  } catch {
    return null;
  }
}

function sessionKey(secret: string, cookieKey: string): Buffer {
  return createHash('sha256').update(`kiosk-session\u0000${secret}\u0000${cookieKey}`).digest();
}

/** The organizer's session, sealed to one kiosk start. Stored server-side only. */
export function sealSession(secret: string, cookieKey: string, stationId: string, session: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', sessionKey(secret, cookieKey), iv);
  cipher.setAAD(Buffer.from(stationId));
  const body = Buffer.concat([cipher.update(session), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

/** The held session, or null for the wrong cookie key, kiosk or secret. */
export function openSession(secret: string, cookieKey: string, stationId: string, sealed: string | null | undefined): string | null {
  if (!sealed) return null;
  try {
    const raw = Buffer.from(sealed, 'base64url');
    if (raw.length < 29) return null;
    const decipher = createDecipheriv('aes-256-gcm', sessionKey(secret, cookieKey), raw.subarray(0, 12));
    decipher.setAAD(Buffer.from(stationId));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString() || null;
  } catch {
    return null;
  }
}

/** Where the dashboard is served when nothing says otherwise. */
export const DASHBOARD_ORIGIN = 'https://dashboard.knowledgegraph.tech';

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/**
 * The origin a middleware redirect should name (T542). Not `nextUrl.origin`:
 * behind the droplet's Apache, Next is bound to 127.0.0.1 and reports itself
 * as `http://localhost:PORT`, which on an attendee's laptop is nothing. A
 * relative Location is not an option either: Next's middleware adapter parses
 * it with no base and throws.
 *
 * So: the configured public origin when the browser asked for its host,
 * either directly (`Host`) or through the proxy (`X-Forwarded-Host`, last
 * value, which wins). A loopback host is only used when that is the host the
 * browser itself asked for, which is local development. Anything else,
 * including a host nobody configured, gets the configured origin: a header
 * can never send the kiosk somewhere else.
 */
export function redirectOrigin(
  headers: { host?: string | null; forwardedHost?: string | null; forwardedProto?: string | null },
  configured: string | undefined = DASHBOARD_ORIGIN,
): string {
  let origin = DASHBOARD_ORIGIN;
  try {
    origin = new URL(configured || DASHBOARD_ORIGIN).origin;
  } catch {}
  // The host the browser asked for. Apache's mod_proxy appends it to
  // X-Forwarded-Host, so the last value is the one our own proxy saw (earlier
  // ones came from the client); with no proxy, Next copies Host there itself.
  const asked = (headers.forwardedHost?.split(',').pop() || headers.host || '').trim().toLowerCase();
  if (asked && LOOPBACK.test(asked)) {
    const proto = headers.forwardedProto?.split(',').pop()?.trim() === 'https' ? 'https' : 'http';
    // Next writes 127.0.0.1 as localhost in X-Forwarded-Host; keep the Host the browser used.
    const host = (headers.host ?? '').trim().toLowerCase();
    return `${proto}://${LOOPBACK.test(host) ? host : asked}`;
  }
  return origin;
}

/** Is this path the kiosk itself? Everything else is locked while the kiosk cookie is set. */
export function isKioskPath(path: string): boolean {
  return path === KIOSK_PATH || path.startsWith(`${KIOSK_PATH}/`);
}

// ---------------------------------------------------------------------------
// The badge
// ---------------------------------------------------------------------------

export const BADGE_SIZES: Record<BadgeSize, { label: string; width: string; height: string; page: string; note: string }> = {
  '4x3': {
    label: '4 × 3 in label',
    width: '4in',
    height: '3in',
    page: '4in 3in',
    note: 'Label printers: Brother QL-1100 series on 4 in continuous tape, Zebra ZD421 or ZD621, DYMO LabelWriter 5XL.',
  },
  a6: {
    label: 'A6 card',
    width: '105mm',
    height: '148mm',
    page: '105mm 148mm',
    note: 'Any office printer that takes A6 card, or an A6 insert for a badge holder.',
  },
};

export function badgeSize(value: unknown): BadgeSize {
  return value === 'a6' ? 'a6' : '4x3';
}

/** Colours a ticket type's band takes when it has no category, in a fixed order. */
const TICKET_BANDS = [
  { band: '#2180B2', text: '#FFFFFF' },
  { band: '#2E7D4F', text: '#FFFFFF' },
  { band: '#6B4FA1', text: '#FFFFFF' },
  { band: '#B3261E', text: '#FFFFFF' },
  { band: '#F68621', text: '#1A1A1A' },
  { band: '#5F6B7A', text: '#FFFFFF' },
];

/**
 * The band along the foot of the badge. A category, when the person has one,
 * because the organizer chose its colour (Attendees › Categories, and the
 * ticket rule there colours a whole ticket type). Otherwise the ticket type
 * itself, in a colour that is the same for every badge of that type.
 */
export function badgeBand(
  ticketType: string | undefined,
  category: { name: string; band: string; text: string } | undefined,
): { label: string; band: string; text: string } | null {
  if (category) return { label: category.name, band: category.band, text: category.text };
  if (!ticketType) return null;
  const h = createHash('sha256').update(ticketType.trim().toLowerCase()).digest();
  return { label: ticketType, ...TICKET_BANDS[h[0] % TICKET_BANDS.length] };
}

// ---------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------

/** Is this check-in's station a kiosk? */
export const isKioskStation = (stationId: string) => stationId.startsWith('kiosk_');

/**
 * Check-ins per station, busiest first, for the "By station" chart on
 * Attendee Check-in. A kiosk is named as one, so its share of the door is
 * visible beside the staffed desks; the desk list's button is "Desk list".
 */
export function stationBars(
  checkIns: { stationId: string; stationLabel: string }[],
): { label: string; count: number; pct: number }[] {
  const counts = new Map<string, number>();
  for (const c of checkIns) {
    const name =
      c.stationId === 'dashboard'
        ? 'Desk list'
        : isKioskStation(c.stationId)
          ? `${c.stationLabel} (kiosk)`
          : c.stationLabel || c.stationId;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const top = Math.max(1, ...counts.values());
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([label, count]) => ({ label, count, pct: Math.round((count / top) * 100) }));
}
