import { describe, expect, it } from "vitest";

import { readScannedCode } from "./leads-core.js";
import {
  classifyScan,
  connectionId,
  connectQrPayload,
  connectStep,
  connectTokenFromBytes,
  contactCardFrom,
  contactsCsv,
  contactsVCard,
  isConnectToken,
  normaliseLeadAnswers,
  normaliseLeadTags,
  normaliseQualifiers,
  sameStaffClaim,
  sponsorLeadRow,
  sponsorLeadsCsv,
  staffClaimValue,
  staffEmailsOf,
  staffSponsorIds,
} from "./networking.js";

const TOKEN = "abcdefghijklmnopqrstuvwxyzABCD12";
const QR_SECRET = "Zx9_-Qw8Er7Ty6Ui5Op4As3Df2Gh1Jk0"; // 32 chars, the badge shape

describe("connect QR", () => {
  it("is prefixed, so the check-in reader refuses it", () => {
    const payload = connectQrPayload(TOKEN);
    expect(payload).toBe(`kgc-connect:${TOKEN}`);
    expect(readScannedCode(payload)).toBeNull();
  });

  it("refuses a token that is not 32 base64url characters", () => {
    expect(() => connectQrPayload("short")).toThrow();
    expect(isConnectToken(`${TOKEN}x`)).toBe(false);
    expect(isConnectToken("abcdefghijklmnopqrstuvwxyzABCD1!")).toBe(false);
  });

  it("builds a 32-character token from 24 bytes", () => {
    const bytes = new Uint8Array(24).map((_, i) => (i * 37 + 11) & 255);
    const t = connectTokenFromBytes(bytes);
    expect(isConnectToken(t)).toBe(true);
    expect(() => connectTokenFromBytes(new Uint8Array(16))).toThrow();
    expect(connectTokenFromBytes(new Uint8Array(24).fill(255))).toBe("_".repeat(32));
  });

  it("classifies what a scanner saw", () => {
    expect(classifyScan(`kgc-connect:${TOKEN}`)).toEqual({ kind: "connect", token: TOKEN });
    expect(classifyScan(QR_SECRET)).toEqual({ kind: "badge", code: QR_SECRET });
    expect(classifyScan("ab12cd")).toEqual({ kind: "badge", code: "AB12CD" });
    expect(classifyScan("kgc-connect:nope")).toEqual({ kind: "other" });
    expect(classifyScan("https://example.com")).toEqual({ kind: "other" });
    expect(classifyScan(undefined)).toEqual({ kind: "other" });
  });

  it("a badge secret is never read as a connect code", () => {
    expect(classifyScan(QR_SECRET).kind).toBe("badge");
    expect(classifyScan(`kgc-connect:${QR_SECRET}`).kind).toBe("connect");
  });
});

describe("connections", () => {
  it("one id per pair, whichever side computes it", () => {
    expect(connectionId("b", "a")).toBe("a_b");
    expect(connectionId("a", "b")).toBe("a_b");
    expect(() => connectionId("a", "a")).toThrow();
  });

  it("decides what a scan does", () => {
    expect(connectStep("a", "a", null)).toBe("self");
    expect(connectStep("a", "b", null)).toBe("create");
    expect(connectStep("a", "b", { status: "pending", requestedBy: "b" })).toBe("accept");
    expect(connectStep("a", "b", { status: "pending", requestedBy: "a" })).toBe("already-sent");
    expect(connectStep("a", "b", { status: "accepted", requestedBy: "b" })).toBe("already-connected");
  });

  it("makes a card without blank optional fields", () => {
    expect(contactCardFrom({ name: "  Ada  Lovelace ", email: "Ada@X.test", company: " ", title: "CTO" })).toEqual({
      name: "Ada Lovelace",
      email: "ada@x.test",
      title: "CTO",
    });
    expect(contactCardFrom({ email: "bob@x.test" }).name).toBe("bob");
  });

  it("exports CSV with the note and neutralised formulas", () => {
    const csv = contactsCsv(
      [{ uid: "u1", name: "=HYPERLINK()", email: "a@x.test", company: "Acme", note: "met at lunch", connectedAtMs: Date.UTC(2027, 4, 4, 15, 0) }],
      "America/New_York",
    );
    expect(csv).toContain("Connected (America/New_York)");
    expect(csv).toContain("2027-05-04 11:00");
    expect(csv).toContain("\t=HYPERLINK()");
    expect(csv).toContain("met at lunch");
  });

  it("exports vCard 3.0 with escaping", () => {
    const v = contactsVCard([{ uid: "u1", name: "Ada Lovelace", email: "ada@x.test", company: "Acme, Inc; Ltd", note: "line1\nline2" }], "KGC 2027");
    expect(v).toContain("BEGIN:VCARD\r\nVERSION:3.0\r\nN:Lovelace;Ada;;;\r\nFN:Ada Lovelace");
    expect(v).toContain("ORG:Acme\\, Inc\\; Ltd");
    expect(v).toContain("NOTE:Met at KGC 2027. line1\\nline2");
    expect(v.endsWith("END:VCARD\r\n")).toBe(true);
    expect(contactsVCard([], "x")).toBe("");
  });
});

describe("lead retrieval", () => {
  it("normalises tags", () => {
    expect(normaliseLeadTags([" AI ", "ai", "", 3, "Healthcare"])).toEqual(["AI", "Healthcare"]);
    expect(normaliseLeadTags(Array.from({ length: 30 }, (_, i) => `t${i}`))).toHaveLength(10);
    expect(normaliseLeadTags("nope")).toEqual([]);
  });

  it("normalises qualifiers: keeps ids, drops blanks and one-option choices", () => {
    const q = normaliseQualifiers([
      { id: "q2", label: "Budget?", kind: "choice", options: ["<10k", "10-50k", "<10k"] },
      { label: "Timeline", kind: "text" },
      { label: "", kind: "text" },
      { label: "Only one", kind: "choice", options: ["x"] },
      { id: "q2", label: "Dup id", kind: "text" },
    ]);
    expect(q).toEqual([
      { id: "q2", label: "Budget?", kind: "choice", options: ["<10k", "10-50k"] },
      { id: "q1", label: "Timeline", kind: "text" },
      { id: "q3", label: "Dup id", kind: "text" },
    ]);
  });

  it("keeps answers only for real questions and real options", () => {
    const qs = normaliseQualifiers([
      { id: "q1", label: "Budget", kind: "choice", options: ["Low", "High"] },
      { id: "q2", label: "Notes", kind: "text" },
    ]);
    expect(normaliseLeadAnswers({ q1: "Huge", q2: "  soon ", q9: "x" }, qs)).toEqual({ q2: "soon" });
    expect(normaliseLeadAnswers({ q1: "High" }, qs)).toEqual({ q1: "High" });
  });

  it("finds the sponsors an address staffs, ignoring case", () => {
    const contacts = [
      { sponsorId: "b", staff: [{ email: "Ana@Acme.test" }] },
      { sponsorId: "a", staff: [{ email: "ana@acme.test" }, { email: "x@y.test" }] },
      { sponsorId: "c", staff: [{ email: "other@acme.test" }] },
    ];
    expect(staffSponsorIds(" ANA@acme.test", contacts)).toEqual(["a", "b"]);
    expect(staffSponsorIds("", contacts)).toEqual([]);
    expect(staffEmailsOf([{ email: "B@x.test" }, { email: "a@x.test" }, { email: "b@x.test" }])).toEqual(["a@x.test", "b@x.test"]);
  });

  it("compares claims as sets", () => {
    expect(staffClaimValue([])).toBeNull();
    expect(sameStaffClaim(["b", "a"], ["a", "b"])).toBe(true);
    expect(sameStaffClaim(undefined, null)).toBe(true);
    expect(sameStaffClaim(["a"], null)).toBe(false);
  });

  it("exports leads with a column per qualifier", () => {
    const qs = normaliseQualifiers([{ id: "q1", label: "Budget", kind: "choice", options: ["Low", "High"] }]);
    const csv = sponsorLeadsCsv(
      [
        sponsorLeadRow("reg_1", {
          name: "Ada",
          email: "ada@x.test",
          rating: "hot",
          tags: ["AI", "Pharma"],
          answers: { q1: "High" },
          scannedBy: { uid: "s", name: "Sam", email: "sam@acme.test" },
          scannedAt: { toMillis: () => Date.UTC(2027, 4, 4, 15, 0) },
        }),
      ],
      qs,
      "America/New_York",
    );
    const [head, row] = csv.replace(/^﻿/, "").split("\r\n");
    expect(head).toBe("Name,Company,Job title,Email,Scanned (America/New_York),Rating,Tags,Budget,Note,Scanned by");
    expect(row).toBe("Ada,,,ada@x.test,2027-05-04 11:00,Hot,AI; Pharma,High,,Sam");
  });

  it("reads the older attendee request shape", () => {
    expect(sponsorLeadRow("u1", { uid: "u1", name: "Bo", email: "bo@x.test", message: "Send a deck", createdAt: { toMillis: () => 5 } })).toEqual({
      registrationId: "u1",
      name: "Bo",
      email: "bo@x.test",
      note: "Send a deck",
      scannedAtMs: 5,
    });
  });
});
