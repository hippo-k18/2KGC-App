/**
 * Sponsors and exhibitors as one list (T523). Pure: no Firestore, no React,
 * so the app, both websites and the dashboard read the same answers and the
 * tests pin them without an emulator.
 *
 * ── The migration, in one paragraph ─────────────────────────────────────────
 *
 * Nothing is rewritten. A sponsor document written before T523 has none of
 * `exhibitor`, `hidden`, `archivedAt` or `links`, and every reader below treats
 * an absent field as the old behaviour: shown, and an exhibitor exactly when it
 * has a booth location. `exhibitorListings/{id}` keeps working too: a listing
 * whose id is also a sponsor's folds into that sponsor (and makes it an
 * exhibitor); a listing with no sponsor joins the one list as an exhibitor with
 * no tier. The `exhibitors/{id}` records, their lead desks and the booth map are
 * untouched. A later, optional backfill can stamp `exhibitor: true|false` on
 * every sponsor so the fallback is never needed; it is not required for
 * anything to read correctly.
 */

import type { SponsorDraft, SponsorOnboardingStatus } from "./models.js";

/** The fields of a sponsor document these helpers read. */
export interface SponsorLike {
  id: string;
  name: string;
  tier: string;
  logoURL?: string;
  description?: string;
  boothLocation?: string;
  exhibitor?: boolean;
  hidden?: boolean;
  archivedAt?: unknown;
}

/** The fields of an exhibitor listing these helpers read. */
export interface ExhibitorListingLike {
  id: string;
  name: string;
  boothNumber?: string;
  logoURL?: string;
  description?: string;
}

/** Shown on the app and the website: not hidden, not archived. */
export function isSponsorListed(s: Pick<SponsorLike, "hidden" | "archivedAt">): boolean {
  return s.hidden !== true && (s.archivedAt === undefined || s.archivedAt === null);
}

/**
 * Has a booth or stand. An explicit `exhibitor` wins; a document written
 * before T523 is an exhibitor when it has a booth location, and also when an
 * exhibitor listing shares its id.
 */
export function isSponsorExhibitor(
  s: Pick<SponsorLike, "exhibitor" | "boothLocation">,
  hasListing = false,
): boolean {
  if (typeof s.exhibitor === "boolean") return s.exhibitor;
  return Boolean(s.boothLocation?.trim()) || hasListing;
}

/** One row of the merged list. */
export interface SponsorEntry {
  id: string;
  name: string;
  /** The sponsor's tier id, or null for an exhibitor that is not a sponsor. */
  tier: string | null;
  logoURL?: string;
  description?: string;
  /** The booth number, from the sponsor or from its listing. */
  booth?: string;
  exhibitor: boolean;
  /** Which detail screen opens it. */
  kind: "sponsor" | "exhibitor";
}

/**
 * Sponsors plus exhibitor listings, as one list.
 *
 * Hidden and archived sponsors are dropped. A listing that shares a sponsor's
 * id is that sponsor's booth, so it adds the booth number (when the sponsor has
 * none) and the Exhibitor tag rather than a second row. A listing whose
 * sponsor is hidden or archived is dropped with it, so hiding a sponsor cannot
 * leave its booth behind under the exhibitors.
 */
export function mergeSponsorList(
  sponsors: readonly SponsorLike[],
  listings: readonly ExhibitorListingLike[],
): SponsorEntry[] {
  const listingById = new Map(listings.map((l) => [l.id, l]));
  const sponsorIds = new Set(sponsors.map((s) => s.id));
  const out: SponsorEntry[] = [];

  for (const s of sponsors) {
    if (!isSponsorListed(s)) continue;
    const listing = listingById.get(s.id);
    const exhibitor = isSponsorExhibitor(s, Boolean(listing));
    out.push({
      id: s.id,
      name: s.name,
      tier: s.tier,
      logoURL: s.logoURL || listing?.logoURL,
      description: s.description || listing?.description,
      booth: exhibitor ? s.boothLocation?.trim() || listing?.boothNumber || undefined : undefined,
      exhibitor,
      kind: "sponsor",
    });
  }

  for (const l of listings) {
    if (sponsorIds.has(l.id)) continue;
    out.push({
      id: l.id,
      name: l.name,
      tier: null,
      logoURL: l.logoURL,
      description: l.description,
      booth: l.boothNumber,
      exhibitor: true,
      kind: "exhibitor",
    });
  }

  return out;
}

/** The sponsor behind a session, or null when there is none to show. */
export function sessionSponsor<S extends SponsorLike>(
  session: { sponsorId?: string | null },
  sponsorsById: ReadonlyMap<string, S>,
): S | null {
  const id = session.sponsorId;
  if (!id) return null;
  const s = sponsorsById.get(id);
  return s && isSponsorListed(s) ? s : null;
}

/** "Sponsored by Acme". */
export function sponsoredByLabel(name: string): string {
  return `Sponsored by ${name}`;
}

// ---------------------------------------------------------------------------
// Onboarding
// ---------------------------------------------------------------------------

/** How long an onboarding link stays open. */
export const SPONSOR_INVITE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const ONBOARDING_LABELS: Record<SponsorOnboardingStatus | "none", string> = {
  none: "Not invited",
  invited: "Invited",
  submitted: "Ready to review",
  approved: "Approved",
  revoked: "Link stopped",
};

/**
 * The onboarding status a sponsor row shows: its latest invite's, or `none`.
 * An approved invite outranks a newer revoked one (copying a fresh link and
 * stopping it does not undo an approval).
 */
export function onboardingStatusOf(
  invites: readonly { status: SponsorOnboardingStatus; invitedAtMs: number }[],
): SponsorOnboardingStatus | "none" {
  if (invites.length === 0) return "none";
  const latest = [...invites].sort((a, b) => b.invitedAtMs - a.invitedAtMs);
  const live = latest.find((i) => i.status !== "revoked");
  if (!live) return "revoked";
  if (latest[0].status === "revoked" && live.status !== "approved") return "revoked";
  return live.status;
}

/**
 * Whether an invite's link opens for editing right now.
 *
 * `iat` is the token's issue time. An invite stops opening when it is past
 * `expiresAt`, when it was revoked, when a newer link superseded the token
 * (`linksValidFrom`), or when it belongs to another event. Approved invites
 * open read-only: `canEdit` is false.
 */
export function inviteAccess(input: {
  iat: number;
  nowMs: number;
  eventId: string;
  invite: { eventId: string; status: SponsorOnboardingStatus; expiresAt: number; linksValidFrom?: number } | null;
}): { opens: boolean; canEdit: boolean } {
  const inv = input.invite;
  if (!inv) return { opens: false, canEdit: false };
  if (inv.eventId !== input.eventId) return { opens: false, canEdit: false };
  if (inv.status === "revoked") return { opens: false, canEdit: false };
  if (typeof inv.linksValidFrom === "number" && input.iat < inv.linksValidFrom) {
    return { opens: false, canEdit: false };
  }
  if (input.nowMs > inv.expiresAt) return { opens: false, canEdit: false };
  return { opens: true, canEdit: inv.status !== "approved" };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MAX_SPONSOR_STAFF = 20;
export const MAX_SPONSOR_LINKS = 6;
export const MAX_SPONSOR_DESCRIPTION = 2000;

/** `example.com` → `https://example.com`; '' stays ''; not a web address → null. */
export function normaliseSponsorUrl(raw: string): string | null {
  const v = raw.trim();
  if (!v) return "";
  const withScheme = /^https?:\/\//i.test(v) ? v : `https://${v}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (!u.hostname.includes(".")) return null;
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * Staff from a textarea: one person per line, `Name, email` or `Name <email>`,
 * an optional third part after a comma is their role. Blank lines are skipped.
 */
export function parseStaffLines(raw: string): {
  staff: { name: string; email: string; role?: string }[];
  error?: string;
} {
  const staff: { name: string; email: string; role?: string }[] = [];
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const [i, line] of lines.entries()) {
    const angle = /^(.*?)<([^>]+)>\s*(?:,\s*(.*))?$/.exec(line);
    let name: string;
    let email: string;
    let role: string | undefined;
    if (angle) {
      name = angle[1].replace(/,\s*$/, "").trim();
      email = angle[2].trim();
      role = angle[3]?.trim() || undefined;
    } else {
      const parts = line.split(",").map((p) => p.trim());
      name = parts[0] ?? "";
      email = parts[1] ?? "";
      role = parts.slice(2).join(", ").trim() || undefined;
    }
    if (!name || !EMAIL.test(email)) {
      return { staff: [], error: `Line ${i + 1} needs a name and an email, like "Ana Diaz, ana@example.com".` };
    }
    staff.push({ name: name.slice(0, 120), email: email.toLowerCase().slice(0, 254), ...(role ? { role: role.slice(0, 80) } : {}) });
  }
  if (staff.length > MAX_SPONSOR_STAFF) {
    return { staff: [], error: `Up to ${MAX_SPONSOR_STAFF} people. Send the rest to the organizers.` };
  }
  return { staff };
}

/** Staff back into the textarea form `parseStaffLines` reads. */
export function staffToLines(staff: readonly { name: string; email: string; role?: string }[] | undefined): string {
  return (staff ?? []).map((p) => [p.name, p.email, p.role].filter(Boolean).join(", ")).join("\n");
}

/** Links from a textarea: one per line, `Label, https://…` or a bare URL. */
export function parseLinkLines(raw: string): { links: { label: string; url: string }[]; error?: string } {
  const links: { label: string; url: string }[] = [];
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const [i, line] of lines.entries()) {
    const comma = line.lastIndexOf(",");
    const label = comma > 0 ? line.slice(0, comma).trim() : "";
    const urlRaw = comma > 0 ? line.slice(comma + 1).trim() : line;
    const url = normaliseSponsorUrl(urlRaw);
    if (!url) return { links: [], error: `Line ${i + 1} is not a web address.` };
    links.push({ label: (label || new URL(url).hostname.replace(/^www\./, "")).slice(0, 60), url });
  }
  if (links.length > MAX_SPONSOR_LINKS) return { links: [], error: `Up to ${MAX_SPONSOR_LINKS} links.` };
  return { links };
}

export function linksToLines(links: readonly { label: string; url: string }[] | undefined): string {
  return (links ?? []).map((l) => `${l.label}, ${l.url}`).join("\n");
}

export const MAX_SPONSOR_BOOTH_NEEDS = 1000;
export const MAX_SPONSOR_TALK_TITLE = 200;

/**
 * Booth needs and the talk title, checked the same way on the onboarding form
 * and on the dashboard's sponsor form (T551). Booth needs are cut at
 * `MAX_SPONSOR_BOOTH_NEEDS`; a talk title over `MAX_SPONSOR_TALK_TITLE` is an
 * error.
 */
export function checkSponsorRequests(form: { boothNeeds: string; sessionTitle: string }): {
  boothNeeds: string;
  sessionTitle: string;
  fieldErrors: { sessionTitle?: string };
} {
  const boothNeeds = form.boothNeeds.trim().slice(0, MAX_SPONSOR_BOOTH_NEEDS);
  const sessionTitle = form.sessionTitle.trim();
  return {
    boothNeeds,
    sessionTitle,
    fieldErrors:
      sessionTitle.length > MAX_SPONSOR_TALK_TITLE
        ? { sessionTitle: `Keep the talk title under ${MAX_SPONSOR_TALK_TITLE} characters.` }
        : {},
  };
}

/**
 * Checks the onboarding form. Returns the draft to store, or field errors.
 * `logoURL` is not read from the form: the store sets it from the upload.
 */
export function validateSponsorDraft(form: {
  name: string;
  description: string;
  website: string;
  links: string;
  wantsBooth: boolean;
  boothNeeds: string;
  staff: string;
  sessionTitle: string;
}): { draft: SponsorDraft; fieldErrors?: undefined } | { draft?: undefined; fieldErrors: Record<string, string> } {
  const fieldErrors: Record<string, string> = {};
  const name = form.name.trim();
  if (name.length < 2) fieldErrors.name = "Enter your company name.";
  if (name.length > 120) fieldErrors.name = "Keep the company name under 120 characters.";
  const description = form.description.trim();
  if (description.length > MAX_SPONSOR_DESCRIPTION) {
    fieldErrors.description = `Keep the description under ${MAX_SPONSOR_DESCRIPTION} characters.`;
  }
  const website = normaliseSponsorUrl(form.website);
  if (website === null) fieldErrors.website = "That is not a web address. Use something like https://example.com.";
  const links = parseLinkLines(form.links);
  if (links.error) fieldErrors.links = links.error;
  const staff = parseStaffLines(form.staff);
  if (staff.error) fieldErrors.staff = staff.error;
  const requests = checkSponsorRequests(form);
  const { boothNeeds, sessionTitle } = requests;
  if (requests.fieldErrors.sessionTitle) fieldErrors.sessionTitle = requests.fieldErrors.sessionTitle;

  if (Object.keys(fieldErrors).length) return { fieldErrors };
  return {
    draft: {
      name,
      ...(description ? { description } : {}),
      ...(website ? { website } : {}),
      links: links.links,
      wantsBooth: form.wantsBooth,
      ...(form.wantsBooth && boothNeeds ? { boothNeeds } : {}),
      staff: staff.staff,
      ...(sessionTitle ? { sessionTitle } : {}),
    },
  };
}
