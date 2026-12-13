import { describe, expect, it } from "vitest";
import {
  certificateCode,
  certificateDocId,
  defaultCertificateTemplates,
  eligibility,
  holdsTier,
  parseCertificateDocId,
  planCertificates,
  templateProblem,
  visibleCertificates,
  type CertificateCandidate,
  type TierShape,
} from "./certificates-core.js";

const tiers: TierShape[] = [
  { id: "main-conference", name: "Main Conference" },
  { id: "continuing-education", name: "Continuing education units" },
  {
    id: "main-conference-continuing-education",
    name: "Main Conference + Continuing education units",
    bundleOf: ["main-conference", "continuing-education"],
  },
  { id: "workshops", name: "Workshops" },
];

const person = (over: Partial<CertificateCandidate> = {}): CertificateCandidate => ({
  registrationId: "reg_a",
  name: "Ada Lovelace",
  email: "ada@example.com",
  status: "active",
  ticketType: "Main Conference",
  doorCheckedIn: true,
  sessions: [
    { title: "Keynote", minutes: 60 },
    { title: "Panel", minutes: 45 },
  ],
  surveysSubmitted: [],
  ...over,
});

const [attendance, ce] = defaultCertificateTemplates();

describe("certificate ids and codes", () => {
  it("keys one certificate per template per registration", () => {
    expect(certificateDocId("ce", "reg_abc")).toBe("ce__reg_abc");
    expect(parseCertificateDocId("ce__reg_abc")).toEqual({ templateId: "ce", registrationId: "reg_abc" });
  });

  it("reads a legacy registration-keyed certificate as attendance", () => {
    expect(parseCertificateDocId("reg_abc")).toEqual({ templateId: "attendance", registrationId: "reg_abc" });
  });

  it("prints a stable, short, readable code", () => {
    const code = certificateCode("ce__reg_abc", "kgc-2027");
    expect(code).toMatch(/^KGC27-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(certificateCode("ce__reg_abc", "kgc-2027")).toBe(code);
    expect(certificateCode("attendance__reg_abc", "kgc-2027")).not.toBe(code);
  });

  it("does not repeat a code across a thousand certificates", () => {
    const codes = new Set(Array.from({ length: 2000 }, (_, i) => certificateCode(`ce__reg_${i}`)));
    expect(codes.size).toBe(2000);
  });
});

describe("the CE add-on restriction", () => {
  it("counts the bundle, the add-on itself and an extra", () => {
    expect(holdsTier({ ticketType: "Main Conference + Continuing education units" }, "continuing-education", tiers)).toBe(true);
    expect(holdsTier({ ticketType: "Continuing education units" }, "continuing-education", tiers)).toBe(true);
    expect(
      holdsTier({ ticketType: "Main Conference", extras: [{ tierId: "continuing-education" }] }, "continuing-education", tiers),
    ).toBe(true);
  });

  it("refuses a plain Main Conference or Workshops ticket", () => {
    expect(holdsTier({ ticketType: "Main Conference" }, "continuing-education", tiers)).toBe(false);
    expect(holdsTier({ ticketType: "Main Conference", extraNames: ["Workshops"] }, "continuing-education", tiers)).toBe(false);
    expect(holdsTier({}, "continuing-education", tiers)).toBe(false);
  });

  it("keeps a CE template away from people without the add-on", () => {
    expect(eligibility(ce, person(), tiers)).toEqual({ ok: false, reason: "no-ceu" });
    expect(eligibility(ce, person({ ticketType: "Main Conference + Continuing education units" }), tiers)).toEqual({ ok: true });
  });
});

describe("issue rules", () => {
  it("door: checked in at the main entrance", () => {
    expect(eligibility(attendance, person(), tiers).ok).toBe(true);
    expect(eligibility(attendance, person({ doorCheckedIn: false }), tiers)).toEqual({ ok: false, reason: "no-door" });
  });

  it("sessions: at least N session check-ins", () => {
    const t = { ...attendance, rule: "sessions" as const, minSessions: 3 };
    expect(eligibility(t, person(), tiers)).toEqual({ ok: false, reason: "too-few-sessions" });
    expect(eligibility({ ...t, minSessions: 2 }, person(), tiers).ok).toBe(true);
  });

  it("survey: answered the chosen survey", () => {
    const t = { ...attendance, rule: "survey" as const, surveyId: "s1" };
    expect(eligibility(t, person(), tiers)).toEqual({ ok: false, reason: "no-survey" });
    expect(eligibility(t, person({ surveysSubmitted: ["s1"] }), tiers).ok).toBe(true);
    expect(eligibility({ ...t, surveyId: undefined }, person({ surveysSubmitted: ["s1"] }), tiers).ok).toBe(false);
  });

  it("never issues to a cancelled, transferred or demo registration", () => {
    expect(eligibility(attendance, person({ status: "cancelled" }), tiers).ok).toBe(false);
    expect(eligibility(attendance, person({ status: "transferred" }), tiers).ok).toBe(false);
    expect(eligibility(attendance, person({ demo: true }), tiers).ok).toBe(false);
  });
});

describe("planning a run", () => {
  const ceHolder = person({ registrationId: "reg_b", name: "Bea", ticketType: "Main Conference + Continuing education units" });

  it("pins hours and titles, and CE credit from sessions when none is fixed", () => {
    const [only] = planCertificates(ce, [person(), ceHolder], tiers, "kgc-2027");
    expect(only).toMatchObject({
      docId: "ce__reg_b",
      minutes: 105,
      ceMinutes: 105,
      sessionTitles: ["Keynote", "Panel"],
      certificateCode: certificateCode("ce__reg_b", "kgc-2027"),
    });
  });

  it("uses the fixed CE hours when the template sets them", () => {
    const [only] = planCertificates({ ...ce, ceMinutes: 6 * 60 }, [ceHolder], tiers);
    expect(only.ceMinutes).toBe(360);
  });

  it("puts no CE credit on an attendance certificate", () => {
    const [only] = planCertificates(attendance, [person()], tiers);
    expect(only.ceMinutes).toBeUndefined();
  });
});

describe("legacy certificates", () => {
  it("hides a legacy one once the attendance template has replaced it", () => {
    const rows = [
      { id: "reg_a" },
      { id: "attendance__reg_a" },
      { id: "reg_b" },
      { id: "ce__reg_b" },
    ];
    expect(visibleCertificates(rows).map((r) => r.id)).toEqual(["attendance__reg_a", "reg_b", "ce__reg_b"]);
  });
});

describe("template form", () => {
  it("asks for what a certificate cannot go without", () => {
    expect(templateProblem({ ...attendance, signatoryName: "" })).toMatch(/signs/);
    expect(templateProblem({ ...attendance, signatoryName: "F" })).toBeNull();
    expect(templateProblem({ ...attendance, signatoryName: "F", rule: "survey" })).toMatch(/survey/);
    expect(templateProblem({ ...attendance, signatoryName: "F", rule: "sessions", minSessions: 0 })).toMatch(/sessions/);
    expect(templateProblem({ ...attendance, id: "Bad_Id", signatoryName: "F" })).toMatch(/id/);
  });
});
