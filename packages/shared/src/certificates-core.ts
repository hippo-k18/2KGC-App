import { EVENT } from "./event.js";
import type { CertificateKind, CertificateRule } from "./models.js";
import { heldTicketNames } from "./ticket-extras.js";

/**
 * Certificates attendees get themselves (T567, Whova's "Certificates").
 *
 * Pure, so the dashboard that issues, the website that renders and the tests
 * all ask the same questions the same way: who qualifies for a template, which
 * ticket holders a CE template is restricted to, what a certificate's document
 * id and printed reference are.
 *
 * ── Document ids ────────────────────────────────────────────────────────────
 *
 * `certificates/{templateId}__{registrationId}`: one certificate per template
 * per person, so re-issuing corrects it rather than adding a second one, and a
 * person can hold an attendance certificate and a CE certificate side by side.
 * Template ids are lower-case slugs with no underscore, so the first `__` is
 * always the separator. Certificates issued before templates existed are
 * `certificates/{registrationId}` and read as the attendance template.
 *
 * ── CE credit ───────────────────────────────────────────────────────────────
 *
 * A template's `ceMinutes`, when the organizer sets one, is printed for every
 * holder: accrediting bodies usually approve a fixed number of hours for the
 * programme. Left blank, it is the scheduled length of the sessions the person
 * was counted into, which is what the attendance certificate already prints.
 */

export const LEGACY_TEMPLATE_ID = "attendance";
export const CEU_TIER_ID = "continuing-education";

/** A template id: a short slug, no underscore. */
export const TEMPLATE_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

export function certificateDocId(templateId: string, registrationId: string): string {
  return `${templateId}__${registrationId}`;
}

/** The template and registration a certificate document belongs to. */
export function parseCertificateDocId(
  docId: string,
  doc?: { templateId?: string; registrationId?: string },
): { templateId: string; registrationId: string } {
  const at = docId.indexOf("__");
  if (at > 0) {
    return { templateId: doc?.templateId ?? docId.slice(0, at), registrationId: doc?.registrationId ?? docId.slice(at + 2) };
  }
  return { templateId: doc?.templateId ?? LEGACY_TEMPLATE_ID, registrationId: doc?.registrationId ?? docId };
}

/** Crockford base32: no I, L, O or U, so a code read aloud cannot be misheard. */
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** 32-bit FNV-1a with a seed. Not a secret, only a well spread reference. */
function fnv(text: string, seed: number): number {
  let h = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * The reference printed on a certificate: `KGC27-7QF2-K9MX`.
 *
 * Derived from the document id, so a re-issue keeps the code the person may
 * already have quoted to an accrediting body. 40 bits, so two certificates of
 * one event do not share one. It identifies a certificate; it opens nothing.
 */
export function certificateCode(docId: string, eventId: string = EVENT.id): string {
  // Twenty bits from each of two hashes: four characters each, no BigInt, so
  // the same function runs on Hermes.
  const four = (n: number) => {
    let s = "";
    for (let i = 0; i < 4; i++) {
      s = CROCKFORD[n & 31] + s;
      n >>>= 5;
    }
    return s;
  };
  const out = four(fnv(docId, 0) >>> 12) + four(fnv(docId, 0x9e3779b9) >>> 12);
  const year = /(\d{2})$/.exec(eventId)?.[1] ?? "";
  return `${EVENT.shortName}${year}-${out.slice(0, 4)}-${out.slice(4)}`;
}

/** "3h 30m". The same format the dashboard prints hours in. */
export function formatCertificateHours(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return "0h";
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

export interface CertificateTemplate {
  id: string;
  kind: CertificateKind;
  title: string;
  statement: string;
  signatoryName: string;
  signatoryRole: string;
  logoUrl?: string;
  rule: CertificateRule;
  minSessions?: number;
  surveyId?: string;
  requiresTierId?: string;
  ceMinutes?: number;
  /** False for a built-in default nobody has saved yet. */
  saved: boolean;
}

export const CERTIFICATE_RULE_LABEL: Record<CertificateRule, string> = {
  door: "Checked in at the door",
  sessions: "Attended sessions",
  survey: "Submitted a survey",
};

export const CERTIFICATE_KIND_LABEL: Record<CertificateKind, string> = {
  attendance: "Certificate of Attendance",
  ce: "Continuing Education",
};

/**
 * The two templates an event starts with, before an organizer saves either.
 * Attendance goes to everybody checked in at the door; CE to holders of the
 * Continuing education units add-on counted into at least one session.
 */
export function defaultCertificateTemplates(logoUrl?: string): CertificateTemplate[] {
  return [
    {
      id: "attendance",
      kind: "attendance",
      title: "Certificate of Attendance",
      statement: `attended ${EVENT.name} at ${EVENT.venue}.`,
      signatoryName: "",
      signatoryRole: "",
      ...(logoUrl ? { logoUrl } : {}),
      rule: "door",
      saved: false,
    },
    {
      id: "ce",
      kind: "ce",
      title: "Certificate of Continuing Education",
      statement: `completed continuing education at ${EVENT.name}.`,
      signatoryName: "",
      signatoryRole: "",
      ...(logoUrl ? { logoUrl } : {}),
      rule: "sessions",
      minSessions: 1,
      requiresTierId: CEU_TIER_ID,
      saved: false,
    },
  ];
}

// ---------------------------------------------------------------------------
// Who holds a ticket type
// ---------------------------------------------------------------------------

export interface TierShape {
  id: string;
  name: string;
  bundleOf?: string[];
}

export interface RegistrationTickets {
  ticketType?: string | null;
  extraNames?: string[] | null;
  extras?: { tierId?: string; name?: string }[] | null;
}

/**
 * Whether a registration holds `tierId`: that ticket itself, as an extra on
 * the badge, or inside a bundle ("Main Conference + Continuing education
 * units"). Registrations store ticket names, so names are mapped back to tiers
 * through the catalogue; an extra's stored `tierId` is trusted directly.
 */
export function holdsTier(reg: RegistrationTickets, tierId: string, tiers: readonly TierShape[]): boolean {
  if ((reg.extras ?? []).some((e) => e?.tierId === tierId)) return true;
  const granting = new Set(
    tiers.filter((t) => t.id === tierId || (t.bundleOf ?? []).includes(tierId)).map((t) => t.name),
  );
  return heldTicketNames(reg).some((n) => granting.has(n));
}

// ---------------------------------------------------------------------------
// Eligibility
// ---------------------------------------------------------------------------

/** What the dashboard knows about one registration when it issues. */
export interface CertificateCandidate extends RegistrationTickets {
  registrationId: string;
  name: string;
  email: string;
  status: "active" | "cancelled" | "transferred";
  demo?: boolean;
  doorCheckedIn: boolean;
  /** Sessions this person was counted into, with their scheduled minutes. */
  sessions: { title: string; minutes: number }[];
  /** Survey ids this person has answered. */
  surveysSubmitted: readonly string[];
}

export type IneligibleReason = "not-active" | "no-ceu" | "no-door" | "too-few-sessions" | "no-survey";

export function eligibility(
  template: Pick<CertificateTemplate, "rule" | "minSessions" | "surveyId" | "requiresTierId">,
  c: CertificateCandidate,
  tiers: readonly TierShape[],
): { ok: true } | { ok: false; reason: IneligibleReason } {
  if (c.status !== "active" || c.demo) return { ok: false, reason: "not-active" };
  if (template.requiresTierId && !holdsTier(c, template.requiresTierId, tiers)) {
    return { ok: false, reason: "no-ceu" };
  }
  if (template.rule === "door") {
    return c.doorCheckedIn ? { ok: true } : { ok: false, reason: "no-door" };
  }
  if (template.rule === "sessions") {
    const need = Math.max(1, Math.floor(template.minSessions ?? 1));
    return c.sessions.length >= need ? { ok: true } : { ok: false, reason: "too-few-sessions" };
  }
  if (!template.surveyId) return { ok: false, reason: "no-survey" };
  return c.surveysSubmitted.includes(template.surveyId) ? { ok: true } : { ok: false, reason: "no-survey" };
}

/** What one person's certificate pins, before the store adds timestamps. */
export interface PlannedCertificate {
  docId: string;
  registrationId: string;
  name: string;
  email: string;
  minutes: number;
  sessionTitles: string[];
  ceMinutes?: number;
  certificateCode: string;
}

/** Everybody who qualifies for `template`, with what their certificate states. */
export function planCertificates(
  template: CertificateTemplate,
  candidates: readonly CertificateCandidate[],
  tiers: readonly TierShape[],
  eventId: string = EVENT.id,
): PlannedCertificate[] {
  return candidates
    .filter((c) => eligibility(template, c, tiers).ok)
    .map((c) => {
      const docId = certificateDocId(template.id, c.registrationId);
      const minutes = c.sessions.reduce((n, s) => n + (s.minutes > 0 ? s.minutes : 0), 0);
      const fixed = template.ceMinutes && template.ceMinutes > 0 ? Math.round(template.ceMinutes) : 0;
      return {
        docId,
        registrationId: c.registrationId,
        name: c.name,
        email: c.email,
        minutes,
        sessionTitles: c.sessions.map((s) => s.title),
        ...(template.kind === "ce" ? { ceMinutes: fixed || minutes } : {}),
        certificateCode: certificateCode(docId, eventId),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Which issued certificates a person sees. A legacy
 * `certificates/{registrationId}` document is dropped once the same person
 * has one from the attendance template, which replaced it.
 */
export function visibleCertificates<T extends { id: string; templateId?: string; registrationId?: string }>(
  rows: readonly T[],
): T[] {
  const modern = new Set(
    rows
      .filter((r) => r.id.includes("__"))
      .map((r) => {
        const p = parseCertificateDocId(r.id, r);
        return `${p.templateId}|${p.registrationId}`;
      }),
  );
  return rows.filter((r) => {
    if (r.id.includes("__")) return true;
    const p = parseCertificateDocId(r.id, r);
    return !modern.has(`${LEGACY_TEMPLATE_ID}|${p.registrationId}`);
  });
}

/** Validate an organizer's template form. Returns an error sentence or null. */
export function templateProblem(t: Partial<CertificateTemplate>): string | null {
  if (!t.id || !TEMPLATE_ID_PATTERN.test(t.id)) return "That certificate has no valid id.";
  if (!t.title?.trim()) return "Enter a title.";
  if (!t.statement?.trim()) return "Enter the wording.";
  if (!t.signatoryName?.trim()) return "Enter who signs it.";
  if (t.rule === "sessions" && !(Number.isInteger(t.minSessions) && (t.minSessions ?? 0) >= 1)) {
    return "Enter how many sessions, 1 or more.";
  }
  if (t.rule === "survey" && !t.surveyId) return "Pick the survey.";
  if (t.ceMinutes !== undefined && !(Number.isFinite(t.ceMinutes) && t.ceMinutes >= 0 && t.ceMinutes <= 100 * 60)) {
    return "CE hours must be between 0 and 100.";
  }
  return null;
}
