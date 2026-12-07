import { describe, expect, it } from "vitest";
import {
  inviteAccess,
  isSponsorExhibitor,
  isSponsorListed,
  mergeSponsorList,
  onboardingStatusOf,
  parseLinkLines,
  parseStaffLines,
  sessionSponsor,
  staffToLines,
  validateSponsorDraft,
} from "./sponsors-core.js";

describe("backward compatibility: a sponsor written before T523", () => {
  const old = { id: "acme", name: "Acme", tier: "gold" };
  it("is listed", () => expect(isSponsorListed(old)).toBe(true));
  it("is an exhibitor exactly when it has a booth location", () => {
    expect(isSponsorExhibitor(old)).toBe(false);
    expect(isSponsorExhibitor({ ...old, boothLocation: "A1" })).toBe(true);
    expect(isSponsorExhibitor({ ...old, boothLocation: "  " })).toBe(false);
  });
  it("an explicit flag wins over the fallback", () => {
    expect(isSponsorExhibitor({ exhibitor: false, boothLocation: "A1" })).toBe(false);
    expect(isSponsorExhibitor({ exhibitor: true })).toBe(true);
  });
});

describe("mergeSponsorList", () => {
  const sponsors = [
    { id: "acme", name: "Acme", tier: "gold" },
    { id: "neo", name: "Neo", tier: "platinum", exhibitor: true, boothLocation: "B2" },
    { id: "gone", name: "Gone", tier: "gold", archivedAt: { seconds: 1 } },
    { id: "later", name: "Later", tier: "gold", hidden: true },
  ];
  const listings = [
    { id: "acme", name: "Acme", boothNumber: "A1" },
    { id: "solo", name: "Solo Exhibitor", boothNumber: "C3" },
    { id: "gone", name: "Gone", boothNumber: "D4" },
  ];
  const out = mergeSponsorList(sponsors, listings);

  it("shows each company once, as a sponsor when it is one", () => {
    expect(out.map((e) => e.id)).toEqual(["acme", "neo", "solo"]);
  });
  it("a listing sharing a sponsor id adds the booth and the Exhibitor tag", () => {
    expect(out[0]).toMatchObject({ id: "acme", tier: "gold", exhibitor: true, booth: "A1", kind: "sponsor" });
  });
  it("an exhibitor that is not a sponsor joins with no tier and opens the exhibitor screen", () => {
    expect(out[2]).toMatchObject({ id: "solo", tier: null, exhibitor: true, kind: "exhibitor" });
  });
  it("hidden and archived sponsors drop out, with their booth", () => {
    expect(out.find((e) => e.id === "gone" || e.id === "later")).toBeUndefined();
  });
  it("a non-exhibitor sponsor shows no booth", () => {
    expect(mergeSponsorList([{ id: "x", name: "X", tier: "g", exhibitor: false, boothLocation: "A1" }], [])[0].booth).toBeUndefined();
  });
});

describe("sessionSponsor", () => {
  const map = new Map([
    ["acme", { id: "acme", name: "Acme", tier: "gold" }],
    ["later", { id: "later", name: "Later", tier: "gold", hidden: true }],
  ]);
  it("resolves a listed sponsor and nothing else", () => {
    expect(sessionSponsor({ sponsorId: "acme" }, map)?.name).toBe("Acme");
    expect(sessionSponsor({ sponsorId: "later" }, map)).toBeNull();
    expect(sessionSponsor({ sponsorId: "missing" }, map)).toBeNull();
    expect(sessionSponsor({}, map)).toBeNull();
  });
});

describe("inviteAccess: what a link can do", () => {
  const now = 1_800_000_000_000;
  const inv = { eventId: "kgc-2027", status: "invited" as const, expiresAt: now + 1000, linksValidFrom: now - 5000 };
  const base = { iat: now - 1000, nowMs: now, eventId: "kgc-2027" };
  it("opens and edits while invited or submitted", () => {
    expect(inviteAccess({ ...base, invite: inv })).toEqual({ opens: true, canEdit: true });
    expect(inviteAccess({ ...base, invite: { ...inv, status: "submitted" } })).toEqual({ opens: true, canEdit: true });
  });
  it("is read-only once approved", () => {
    expect(inviteAccess({ ...base, invite: { ...inv, status: "approved" } })).toEqual({ opens: true, canEdit: false });
  });
  it("is closed when expired, revoked, superseded, on another event or missing", () => {
    expect(inviteAccess({ ...base, nowMs: now + 2000, invite: inv }).opens).toBe(false);
    expect(inviteAccess({ ...base, invite: { ...inv, status: "revoked" } }).opens).toBe(false);
    expect(inviteAccess({ ...base, iat: now - 6000, invite: inv }).opens).toBe(false);
    expect(inviteAccess({ ...base, invite: { ...inv, eventId: "kgc-2026" } }).opens).toBe(false);
    expect(inviteAccess({ ...base, invite: null }).opens).toBe(false);
  });
});

describe("onboardingStatusOf", () => {
  it("is none with no invites and the latest status otherwise", () => {
    expect(onboardingStatusOf([])).toBe("none");
    expect(onboardingStatusOf([{ status: "invited", invitedAtMs: 1 }, { status: "submitted", invitedAtMs: 2 }])).toBe("submitted");
  });
  it("a stopped newer link does not undo an approval", () => {
    expect(onboardingStatusOf([{ status: "approved", invitedAtMs: 1 }, { status: "revoked", invitedAtMs: 2 }])).toBe("approved");
    expect(onboardingStatusOf([{ status: "invited", invitedAtMs: 1 }, { status: "revoked", invitedAtMs: 2 }])).toBe("revoked");
  });
});

describe("parsing the textareas", () => {
  it("reads staff in both shapes and round-trips", () => {
    const { staff } = parseStaffLines("Ana Diaz, ANA@x.com, Booth lead\nBo Li <bo@x.com>");
    expect(staff).toEqual([
      { name: "Ana Diaz", email: "ana@x.com", role: "Booth lead" },
      { name: "Bo Li", email: "bo@x.com" },
    ]);
    expect(parseStaffLines(staffToLines(staff)).staff).toEqual(staff);
  });
  it("names the bad staff line", () => {
    expect(parseStaffLines("Ana\nBo, bo@x.com").error).toMatch(/Line 1/);
  });
  it("reads links and refuses a non-web scheme", () => {
    expect(parseLinkLines("LinkedIn, linkedin.com/company/x").links[0]).toEqual({ label: "LinkedIn", url: "https://linkedin.com/company/x" });
    expect(parseLinkLines("javascript:alert(1)").error).toBeTruthy();
  });
});

describe("validateSponsorDraft", () => {
  const form = { name: "Acme", description: "", website: "", links: "", wantsBooth: false, boothNeeds: "power", staff: "", sessionTitle: "" };
  it("drops booth needs without a booth and keeps the lists present", () => {
    expect(validateSponsorDraft(form).draft).toEqual({ name: "Acme", links: [], wantsBooth: false, staff: [] });
  });
  it("needs a name", () => {
    expect(validateSponsorDraft({ ...form, name: "A" }).fieldErrors?.name).toBeTruthy();
  });
});
