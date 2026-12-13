/**
 * Contact exchange and lead retrieval in the app (T563): the shapes, the QR
 * format and the exports, shared by the app, the website and the dashboard.
 *
 * ── Two QR codes, never one ─────────────────────────────────────────────────
 *
 * The badge QR is the registration's `qrSecret` alone, and it checks a person
 * in. The connect QR is a different random token, `kgc-connect:<token>`, that
 * only says "this is me, ask to connect". It never equals and never derives
 * from `qrSecret`, and its `:` makes it unreadable to `readScannedCode`, so a
 * contact scan can never check anybody in and a photo of somebody's connect
 * code cannot get them through the door.
 *
 * ── Documents ───────────────────────────────────────────────────────────────
 *
 * - `connectCodes/{token}`: `ConnectCodeDoc`. Created by its owner; anybody
 *   registered may `get` one by id (that is what holding the token buys) and
 *   nobody may list them but the owner.
 * - `connections/{lo_hi}`: `ConnectionDoc`. One per pair of people, keyed by
 *   both uids sorted, so a second request is the same document.
 * - `connections/{lo_hi}/notes/{uid}`: `ConnectionNoteDoc`, readable only by
 *   that uid.
 * - `sponsors/{id}/leads/{registrationId}`: `SponsorLeadScanDoc`, written by
 *   the website when booth staff scan in the app, then rated and tagged by
 *   staff from the app.
 * - `sponsors/{id}/leadSettings/config`: `LeadSettingsDoc`, the sponsor's
 *   qualifier questions, set in the dashboard.
 *
 * Plain TypeScript: no Firestore import, no React. Tested in
 * `networking.test.ts`.
 */

import { toCsv } from "./csv-core.js";
import { leadTimestamp } from "./leads-core.js";
import { BOOTH_QR_PREFIX, parseBoothCode } from "./passport.js";
import type { Timestamp } from "./models.js";

// ---------------------------------------------------------------------------
// Connect QR
// ---------------------------------------------------------------------------

export const CONNECT_QR_PREFIX = "kgc-connect:";

/** 24 random bytes, base64url: 32 characters. The same length `firestore.rules` checks. */
export const CONNECT_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;

export function isConnectToken(token: unknown): token is string {
  return typeof token === "string" && CONNECT_TOKEN_PATTERN.test(token);
}

export function connectQrPayload(token: string): string {
  if (!isConnectToken(token)) throw new Error("Not a connect token.");
  return `${CONNECT_QR_PREFIX}${token}`;
}

/** Bytes to base64url without padding. 24 bytes give exactly 32 characters. */
export function connectTokenFromBytes(bytes: Uint8Array): string {
  if (bytes.length !== 24) throw new Error("A connect token needs 24 random bytes.");
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += alphabet[(n >> 18) & 63] + alphabet[(n >> 12) & 63] + alphabet[(n >> 6) & 63] + alphabet[n & 63];
  }
  return out;
}

/**
 * What a scanned string is, so each scanner can say something useful about
 * the wrong kind of code instead of "not recognised".
 *
 * `connect` carries the token. `badge` is a check-in badge (the same shapes
 * `readScannedCode` accepts). Anything else, a URL on a poster or an empty
 * frame, is `other`.
 */
export type ScannedKind =
  | { kind: "connect"; token: string }
  | { kind: "badge"; code: string }
  /** A booth's passport code (T566), from its QR or typed as 8 letters. */
  | { kind: "booth"; code: string }
  | { kind: "other" };

export function classifyScan(raw: unknown): ScannedKind {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (s.startsWith(CONNECT_QR_PREFIX)) {
    const token = s.slice(CONNECT_QR_PREFIX.length);
    return isConnectToken(token) ? { kind: "connect", token } : { kind: "other" };
  }
  if (s.toLowerCase().startsWith(BOOTH_QR_PREFIX)) {
    const code = parseBoothCode(s);
    return code ? { kind: "booth", code } : { kind: "other" };
  }
  if (/^[A-Za-z0-9_-]{24,128}$/.test(s)) return { kind: "badge", code: s };
  if (/^[A-Za-z0-9]{6}$/.test(s)) return { kind: "badge", code: s.toUpperCase() };
  const typedBooth = parseBoothCode(s);
  if (typedBooth) return { kind: "booth", code: typedBooth };
  return { kind: "other" };
}

// ---------------------------------------------------------------------------
// Connections
// ---------------------------------------------------------------------------

/** `connections/{id}`: the two uids sorted and joined, so either side computes the same id. */
export function connectionId(a: string, b: string): string {
  if (!a || !b || a === b) throw new Error("A connection needs two different people.");
  return a < b ? `${a}_${b}` : `${b}_${a}`;
}

/** The two uids, sorted, as stored in `users`. */
export function connectionUsers(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

/** What one person shares with the other. Their own, checked against their sign-in address by the rules. */
export interface ContactCard {
  name: string;
  email: string;
  company?: string;
  title?: string;
}

export const CONTACT_CARD_MAX = 200;
export const CONTACT_NOTE_MAX = 1000;

/** `connectCodes/{token}` */
export interface ConnectCodeDoc {
  uid: string;
  eventId: string;
  createdAt: Timestamp;
}

export type ConnectionStatus = "pending" | "accepted";

/**
 * `connections/{lo_hi}`.
 *
 * `cards` holds a card for the requester from the start and one for the other
 * person once they accept. Nobody can write a card but their own: the rules
 * check `cards[uid].email` against the writer's sign-in address.
 */
export interface ConnectionDoc {
  eventId: string;
  users: [string, string];
  requestedBy: string;
  /** The other person's connect token the requester scanned. Proof they held it. */
  viaCode: string;
  status: ConnectionStatus;
  cards: Record<string, ContactCard>;
  createdAt: Timestamp;
  acceptedAt?: Timestamp;
}

/** `connections/{id}/notes/{uid}`: private to that uid. */
export interface ConnectionNoteDoc {
  note: string;
  updatedAt: Timestamp;
}

/**
 * What to do with a scanned connect code, given what is already stored.
 *
 * - `self`: your own code.
 * - `create`: nothing yet; send a request.
 * - `accept`: they already asked you; scanning them back accepts.
 * - `already-sent`: you asked and they have not answered.
 * - `already-connected`: nothing to do.
 */
export type ConnectStep = "self" | "create" | "accept" | "already-sent" | "already-connected";

export function connectStep(
  me: string,
  them: string,
  existing: Pick<ConnectionDoc, "status" | "requestedBy"> | null | undefined,
): ConnectStep {
  if (me === them) return "self";
  if (!existing) return "create";
  if (existing.status === "accepted") return "already-connected";
  return existing.requestedBy === me ? "already-sent" : "accept";
}

/** A card from a profile, trimmed and capped, with blanks left out (rules refuse empty optional fields). */
export function contactCardFrom(input: {
  name?: string | null;
  email: string;
  company?: string | null;
  title?: string | null;
}): ContactCard {
  const clip = (v: string | null | undefined) => (v ?? "").replace(/\s+/g, " ").trim().slice(0, CONTACT_CARD_MAX);
  const email = input.email.trim().toLowerCase();
  const name = clip(input.name) || email.split("@")[0] || "Attendee";
  const company = clip(input.company);
  const title = clip(input.title);
  return { name, email, ...(company ? { company } : {}), ...(title ? { title } : {}) };
}

/** One row of My Contacts, as the exports see it. */
export interface ContactRow extends ContactCard {
  uid: string;
  note?: string;
  connectedAtMs?: number;
}

export function contactsCsv(rows: readonly ContactRow[], timeZone: string): string {
  return toCsv([...rows], [
    { header: "Name", value: (r) => r.name },
    { header: "Company", value: (r) => r.company ?? "" },
    { header: "Job title", value: (r) => r.title ?? "" },
    { header: "Email", value: (r) => r.email },
    { header: `Connected (${timeZone})`, value: (r) => leadTimestamp(r.connectedAtMs, timeZone) },
    { header: "My note", value: (r) => r.note ?? "" },
  ]);
}

/** RFC 6350 text escaping: backslash, comma, semicolon and newlines. */
function vText(s: string): string {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

/** Folds a content line at 75 octets, as RFC 6350 asks. Counted in characters, which is close enough for names. */
function fold(line: string): string {
  if (line.length <= 75) return line;
  const parts: string[] = [line.slice(0, 75)];
  for (let i = 75; i < line.length; i += 74) parts.push(` ${line.slice(i, i + 74)}`);
  return parts.join("\r\n");
}

/** One vCard 3.0 file holding every contact, which Contacts on iPhone and Android both import whole. */
export function contactsVCard(rows: readonly ContactRow[], eventName: string): string {
  const cards = rows.map((r) => {
    const parts = r.name.trim().split(/\s+/);
    const family = parts.length > 1 ? parts[parts.length - 1] : "";
    const given = parts.length > 1 ? parts.slice(0, -1).join(" ") : parts[0] ?? "";
    const lines = [
      "BEGIN:VCARD",
      "VERSION:3.0",
      `N:${vText(family)};${vText(given)};;;`,
      `FN:${vText(r.name)}`,
      ...(r.company ? [`ORG:${vText(r.company)}`] : []),
      ...(r.title ? [`TITLE:${vText(r.title)}`] : []),
      `EMAIL;TYPE=INTERNET:${vText(r.email)}`,
      `NOTE:${vText([`Met at ${eventName}`, r.note ?? ""].filter(Boolean).join(". "))}`,
      "END:VCARD",
    ];
    return lines.map(fold).join("\r\n");
  });
  return cards.length ? `${cards.join("\r\n")}\r\n` : "";
}

// ---------------------------------------------------------------------------
// Lead retrieval
// ---------------------------------------------------------------------------

/**
 * The custom claim that lists the sponsors a person scans leads for. Minted
 * by the website from `sponsorContacts/{id}.staff`, which only the team edits
 * (sponsor self-onboarding is off). A list, because one person can staff two
 * stands.
 */
export const EXHIBITOR_STAFF_CLAIM = "exhibitorStaff";

export const LEAD_RATINGS = ["hot", "warm", "cold"] as const;
export type LeadRating = (typeof LEAD_RATINGS)[number];

export const LEAD_RATING_LABELS: Record<LeadRating, string> = { hot: "Hot", warm: "Warm", cold: "Cold" };

export const LEAD_TAG_MAX = 40;
export const LEAD_TAGS_MAX = 10;
export const LEAD_NOTE_MAX = 500;
export const LEAD_QUALIFIERS_MAX = 10;
export const LEAD_QUESTION_MAX = 200;
export const LEAD_OPTION_MAX = 80;
export const LEAD_OPTIONS_MAX = 10;
export const LEAD_ANSWER_MAX = 300;
/** The fixed id of the one document under `sponsors/{id}/leadSettings`. */
export const LEAD_SETTINGS_DOC = "config";

/** One qualifier question a sponsor asks about every lead, set in the dashboard. */
export interface LeadQualifier {
  /** Stable key for the answer: `q1`, `q2`… so renaming a question keeps its answers. */
  id: string;
  label: string;
  /** `choice` shows the options as buttons; `text` is a short free answer. */
  kind: "choice" | "text";
  options?: string[];
}

/** `sponsors/{id}/leadSettings/config` */
export interface LeadSettingsDoc {
  eventId: string;
  sponsorId: string;
  qualifiers: LeadQualifier[];
  /** Suggested tags offered as chips; staff may type others. */
  tags?: string[];
  updatedAt: Timestamp;
  updatedBy?: string;
}

/** Who scanned, kept on the lead so the stand can see which staffer met them. */
export interface LeadScanner {
  uid: string;
  name: string;
  email: string;
}

/**
 * `sponsors/{id}/leads/{registrationId}`: a badge scanned by booth staff in the
 * app (T563). Keyed by registration so a second scan is the same lead.
 *
 * The person, the time and the consent are written once by the website. Staff
 * then change only `rating`, `tags`, `note`, `answers`, `updatedAt` and
 * `updatedBy` from the app.
 */
export interface SponsorLeadScanDoc {
  eventId: string;
  sponsorId: string;
  registrationId: string;
  source: "app-scan";
  name: string;
  email: string;
  company?: string;
  title?: string;
  rating?: LeadRating;
  tags?: string[];
  note?: string;
  /** Qualifier id → answer. */
  answers?: Record<string, string>;
  scannedBy: LeadScanner;
  scannedAt: Timestamp;
  consent: {
    grantedAt: Timestamp;
    wording: string;
    source: "badge-scan-app";
  };
  updatedAt?: Timestamp;
  updatedBy?: string;
}

/** One lead as the list, the dashboard and the export see it. */
export interface SponsorLeadRow {
  registrationId: string;
  name: string;
  email: string;
  company?: string;
  title?: string;
  rating?: LeadRating;
  tags?: string[];
  note?: string;
  answers?: Record<string, string>;
  scannedByName?: string;
  scannedByEmail?: string;
  scannedAtMs?: number;
}

const clipText = (v: unknown, max: number): string =>
  typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";

export function isLeadRating(v: unknown): v is LeadRating {
  return typeof v === "string" && (LEAD_RATINGS as readonly string[]).includes(v);
}

/** Tags trimmed, de-duplicated without regard to case, capped. */
export function normaliseLeadTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of raw) {
    const tag = clipText(t, LEAD_TAG_MAX);
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length >= LEAD_TAGS_MAX) break;
  }
  return out;
}

/** The dashboard's qualifier editor input, made safe: ids kept or assigned, blanks dropped, everything capped. */
export function normaliseQualifiers(raw: unknown): LeadQualifier[] {
  if (!Array.isArray(raw)) return [];
  const used = new Set<string>();
  const out: LeadQualifier[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const q = item as Record<string, unknown>;
    const label = clipText(q.label, LEAD_QUESTION_MAX);
    if (!label) continue;
    const kind = q.kind === "text" ? "text" : "choice";
    const options =
      kind === "choice"
        ? [...new Set((Array.isArray(q.options) ? q.options : []).map((o) => clipText(o, LEAD_OPTION_MAX)).filter(Boolean))].slice(
            0,
            LEAD_OPTIONS_MAX,
          )
        : [];
    if (kind === "choice" && options.length < 2) continue;
    let id = typeof q.id === "string" && /^q[0-9]{1,3}$/.test(q.id) && !used.has(q.id) ? q.id : "";
    if (!id) {
      let n = 1;
      while (used.has(`q${n}`)) n += 1;
      id = `q${n}`;
    }
    used.add(id);
    out.push({ id, label, kind, ...(kind === "choice" ? { options } : {}) });
    if (out.length >= LEAD_QUALIFIERS_MAX) break;
  }
  return out;
}

/**
 * Answers kept only for questions that exist, a choice only when it is one of
 * the options, everything capped. An answer to a question since deleted is
 * dropped from what is written, not from what was stored.
 */
export function normaliseLeadAnswers(raw: unknown, qualifiers: readonly LeadQualifier[]): Record<string, string> {
  const src = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out: Record<string, string> = {};
  for (const q of qualifiers) {
    const v = clipText(src[q.id], LEAD_ANSWER_MAX);
    if (!v) continue;
    if (q.kind === "choice" && !(q.options ?? []).includes(v)) continue;
    out[q.id] = v;
  }
  return out;
}

/**
 * Which sponsors list this address as staff. Case-folded on both sides, because
 * the team types addresses by hand and an ID token carries whatever the
 * account was made with. Archived sponsors are left out by the caller.
 */
export function staffSponsorIds(
  email: string | null | undefined,
  contacts: readonly { sponsorId: string; staff?: readonly { email?: string }[] }[],
): string[] {
  const me = (email ?? "").trim().toLowerCase();
  if (!me) return [];
  const ids = contacts
    .filter((c) => (c.staff ?? []).some((p) => (p.email ?? "").trim().toLowerCase() === me))
    .map((c) => c.sponsorId);
  return [...new Set(ids)].sort();
}

/** The claim value to store: sorted, unique. `null` means "remove the claim". */
export function staffClaimValue(ids: readonly string[]): string[] | null {
  const v = [...new Set(ids)].sort();
  return v.length ? v : null;
}

/** Whether a stored claim already says the same thing, so a refresh writes nothing. */
export function sameStaffClaim(current: unknown, next: readonly string[] | null): boolean {
  const cur = Array.isArray(current) ? [...new Set(current.filter((v) => typeof v === "string"))].sort() : [];
  const want = next ? [...next] : [];
  return cur.length === want.length && cur.every((v, i) => v === want[i]);
}

/** The lower-cased staff addresses, stored beside the list for the claim refresh. */
export function staffEmailsOf(staff: readonly { email?: string }[]): string[] {
  return [...new Set(staff.map((p) => (p.email ?? "").trim().toLowerCase()).filter(Boolean))].sort();
}

/**
 * What the booth's export holds: who, when, how warm, what they answered, who
 * met them. A column per qualifier, in the dashboard's order, headed with the
 * question.
 */
export function sponsorLeadsCsv(
  rows: readonly SponsorLeadRow[],
  qualifiers: readonly LeadQualifier[],
  timeZone: string,
): string {
  return toCsv([...rows], [
    { header: "Name", value: (r) => r.name },
    { header: "Company", value: (r) => r.company ?? "" },
    { header: "Job title", value: (r) => r.title ?? "" },
    { header: "Email", value: (r) => r.email },
    { header: `Scanned (${timeZone})`, value: (r) => leadTimestamp(r.scannedAtMs, timeZone) },
    { header: "Rating", value: (r) => (r.rating ? LEAD_RATING_LABELS[r.rating] : "") },
    { header: "Tags", value: (r) => (r.tags ?? []).join("; ") },
    ...qualifiers.map((q) => ({ header: q.label, value: (r: SponsorLeadRow) => r.answers?.[q.id] ?? "" })),
    { header: "Note", value: (r) => r.note ?? "" },
    { header: "Scanned by", value: (r) => r.scannedByName ?? r.scannedByEmail ?? "" },
  ]);
}

const millisOf = (t: unknown): number | undefined => {
  const v = t as { toMillis?: () => number } | undefined;
  return typeof v?.toMillis === "function" ? v.toMillis() : undefined;
};

/** A stored lead to a row. Tolerates the older attendee-submitted shape (`SponsorLeadDoc`) on the same path. */
export function sponsorLeadRow(id: string, raw: Record<string, unknown>): SponsorLeadRow {
  const d = raw as Partial<SponsorLeadScanDoc> & { createdAt?: unknown; message?: string };
  const scannedBy = d.scannedBy as LeadScanner | undefined;
  return {
    registrationId: id,
    name: typeof d.name === "string" && d.name ? d.name : (d.email ?? ""),
    email: d.email ?? "",
    ...(d.company ? { company: d.company } : {}),
    ...(d.title ? { title: d.title } : {}),
    ...(isLeadRating(d.rating) ? { rating: d.rating } : {}),
    ...(Array.isArray(d.tags) && d.tags.length ? { tags: d.tags.filter((t) => typeof t === "string") } : {}),
    ...(d.note || d.message ? { note: d.note ?? d.message } : {}),
    ...(d.answers && typeof d.answers === "object" ? { answers: d.answers } : {}),
    ...(scannedBy?.name ? { scannedByName: scannedBy.name } : {}),
    ...(scannedBy?.email ? { scannedByEmail: scannedBy.email } : {}),
    scannedAtMs: millisOf(d.scannedAt) ?? millisOf(d.createdAt),
  };
}

/**
 * What the attendee is asked when booth staff scan them in the app. The web
 * desk's sentence, so the two channels record the same agreement.
 */
export { leadConsentWording as appLeadConsentWording } from "./leads-core.js";
