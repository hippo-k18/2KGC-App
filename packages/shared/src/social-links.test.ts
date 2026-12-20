/**
 * LinkedIn and X links (T509): what a person may type, the one form that is
 * stored, and the attacks the parser and the rules must both refuse. The
 * rules hold the same two patterns, pinned at the bottom.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  LINKEDIN_COMPANY_ERROR,
  LINKEDIN_ERROR,
  LINKEDIN_URL_SOURCE,
  SOCIAL_RAW_MAX,
  SOCIAL_URL_MAX,
  X_ERROR,
  X_URL_SOURCE,
  isLinkedInUrl,
  isXUrl,
  parseLinkedIn,
  parseX,
  publicSocial,
  safeLinkedInUrl,
  safeXUrl,
} from "./social-links.js";

const LI = "https://www.linkedin.com/in/ana-ruiz";
const XU = "https://x.com/ana_ruiz";

describe("parseLinkedIn", () => {
  it.each([
    ["ana-ruiz", LI],
    ["@ana-ruiz", LI],
    ["linkedin.com/in/ana-ruiz", LI],
    ["www.linkedin.com/in/ana-ruiz", LI],
    ["https://www.linkedin.com/in/ana-ruiz", LI],
    ["http://www.linkedin.com/in/ana-ruiz", LI],
    ["https://linkedin.com/in/ana-ruiz/", LI],
    ["HTTPS://WWW.LinkedIn.com/in/ana-ruiz", LI],
    ["https://uk.linkedin.com/in/ana-ruiz", LI],
    ["https://m.linkedin.com/in/ana-ruiz", LI],
    ["https://www.linkedin.com/in/ana-ruiz/?trk=public_profile", LI],
    ["https://www.linkedin.com/in/ana-ruiz#about", LI],
    ["  https://www.linkedin.com/in/ana-ruiz/  ", LI],
    // T611: what people and organizers really paste.
    ["https://www.linkedin.com/in/ana-ruiz?utm_source=share_via&utm_content=profile&utm_medium=member_ios", LI],
    ["https://www.linkedin.com/in/ana-ruiz/?lipi=" + "a".repeat(600), LI],
    ["https://www.linkedin.com/in/ana-ruiz/details/experience/", LI],
    ["https://www.linkedin.com/in/ana-ruiz/recent-activity/all/", LI],
    ["https://www.linkedin.com/in/ana-ruiz/en", LI],
    ["https://de.linkedin.com/in/ana-ruiz/de-de", LI],
    ["https://www.linkedin.com/mwlite/in/ana-ruiz", LI],
    ["https://www.linkedin.com/In/ana-ruiz", LI],
    ["<https://www.linkedin.com/in/ana-ruiz>", LI],
    ["https://www.linkedin.com/in/ana-ruiz,", LI],
    ["\u200ehttps://www.linkedin.com/in/ana-ruiz\u200b", LI],
    ["https://www.linkedin.com/in/Ana_Ruiz-123", "https://www.linkedin.com/in/Ana_Ruiz-123"],
  ])("accepts %j", (input, out) => {
    expect(parseLinkedIn(input)).toEqual({ ok: true, value: out });
  });

  it("encodes a non-ASCII slug, and keeps an encoded one canonical", () => {
    const want = "https://www.linkedin.com/in/jos%C3%A9-garc%C3%ADa";
    expect(parseLinkedIn("linkedin.com/in/josé-garcía")).toEqual({ ok: true, value: want });
    expect(parseLinkedIn("linkedin.com/in/jos%c3%a9-garc%c3%ada")).toEqual({ ok: true, value: want });
    expect(isLinkedInUrl(want)).toBe(true);
  });

  it("treats empty input as no link", () => {
    expect(parseLinkedIn("")).toEqual({ ok: true, value: null });
    expect(parseLinkedIn("   ")).toEqual({ ok: true, value: null });
  });

  it("says why a company page is refused", () => {
    expect(parseLinkedIn("https://www.linkedin.com/company/acme")).toEqual({
      ok: false,
      error: LINKEDIN_COMPANY_ERROR,
    });
    expect(parseLinkedIn("linkedin.com/school/hollowell")).toMatchObject({ ok: false });
    expect(parseLinkedIn("linkedin.com/pub/ana/1/2/3")).toMatchObject({ ok: false });
  });

  it.each([
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)//linkedin.com/in/ana",
    "data:text/html,<script>alert(1)</script>",
    "mailto:ana@example.com",
    "ftp://www.linkedin.com/in/ana-ruiz",
    "https://evil.example/in/ana-ruiz",
    "https://linkedin.com@evil.example/in/ana-ruiz",
    "https://ana:pw@www.linkedin.com/in/ana-ruiz",
    "https://linkedin.com.evil.example/in/ana-ruiz",
    "https://www.linkedin.com.evil.example/in/ana-ruiz",
    "https://evillinkedin.com/in/ana-ruiz",
    "https://a.b.linkedin.com/in/ana-ruiz",
    "https://www.linkedin.com:8443/in/ana-ruiz",
    "https://www.linkedin.com./in/ana-ruiz",
    "https://www.linkedin.com\\@evil.example/in/ana",
    "//evil.example/in/ana-ruiz",
    "https:/www.linkedin.com/in/ana-ruiz",
    "https://www.linkedin.com/in/",
    "https://www.linkedin.com/in/ab",
    "https://www.linkedin.com/in/ana-ruiz/%2e%2e/x",
    "https://www.linkedin.com/in/ana-ruiz//evil.example",
    "?trk=1",
    "https://www.linkedin.com/in/ana/../../company/acme",
    "https://www.linkedin.com/in/%2e%2e",
    "https://www.linkedin.com/in/ana%2Fruiz",
    "https://www.linkedin.com/in/ana%zz",
    "https://www.linkedin.com/feed",
    "https://www.linkedin.com",
    "ana ruiz",
    "ana​ruiz",
    "ana‮ziur",
    "ana\nruiz",
    "ana.ruiz",
    "a".repeat(101),
    "https://www.linkedin.com/in/" + "a".repeat(101),
    "x".repeat(1000),
  ])("refuses %j", (input) => {
    const r = parseLinkedIn(input);
    expect(r.ok).toBe(false);
  });

  it("refuses a non-string", () => {
    expect(parseLinkedIn(42)).toEqual({ ok: false, error: LINKEDIN_ERROR });
    expect(parseLinkedIn(null)).toMatchObject({ ok: false });
    expect(parseLinkedIn({ toString: () => LI })).toMatchObject({ ok: false });
  });
});

describe("parseX", () => {
  it.each([
    ["ana_ruiz", XU],
    ["@ana_ruiz", XU],
    ["x.com/ana_ruiz", XU],
    ["https://x.com/ana_ruiz", XU],
    ["https://x.com/ana_ruiz/", XU],
    ["https://www.x.com/ana_ruiz", XU],
    ["https://twitter.com/ana_ruiz", XU],
    ["http://mobile.twitter.com/ana_ruiz?lang=en", XU],
    ["https://x.com/@ana_ruiz", XU],
    ["  @ana_ruiz ", XU],
    ["A", "https://x.com/A"],
    ["a".repeat(15), `https://x.com/${"a".repeat(15)}`],
  ])("accepts %j", (input, out) => {
    expect(parseX(input)).toEqual({ ok: true, value: out });
  });

  it("treats empty input as no link", () => {
    expect(parseX("")).toEqual({ ok: true, value: null });
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,hi",
    "https://evil.example/ana_ruiz",
    "https://x.com@evil.example/ana_ruiz",
    "https://x.com.evil.example/ana_ruiz",
    "https://xx.com/ana_ruiz",
    "https://twitter.com:444/ana_ruiz",
    "https://x.com/ana_ruiz/status/123",
    "https://x.com/home",
    "https://x.com/i/flow/login",
    "https://x.com/search?q=kgc",
    "https://x.com/",
    "@",
    "@ana-ruiz",
    "ana ruiz",
    "@ana​",
    "a".repeat(16),
    "@émile",
  ])("refuses %j", (input) => {
    expect(parseX(input)).toEqual({ ok: false, error: X_ERROR });
  });
});

describe("stored values", () => {
  it("accepts only the canonical forms", () => {
    expect(isLinkedInUrl(LI)).toBe(true);
    expect(isLinkedInUrl(LI + "/")).toBe(false);
    expect(isLinkedInUrl("https://linkedin.com/in/ana-ruiz")).toBe(false);
    expect(isLinkedInUrl("http://www.linkedin.com/in/ana-ruiz")).toBe(false);
    expect(isXUrl(XU)).toBe(true);
    expect(isXUrl("https://twitter.com/ana_ruiz")).toBe(false);
    expect(isXUrl(XU + "\n")).toBe(false);
  });

  it("never produces more than the rules allow", () => {
    const longest = parseLinkedIn("linkedin.com/in/" + "é".repeat(50));
    expect(longest.ok && longest.value!.length).toBeLessThanOrEqual(SOCIAL_URL_MAX);
  });

  it("re-validates before opening", () => {
    expect(safeLinkedInUrl("https://linkedin.com/in/ana-ruiz/")).toBe(LI);
    expect(safeLinkedInUrl("javascript:alert(1)")).toBeNull();
    expect(safeLinkedInUrl(undefined)).toBeNull();
    expect(safeLinkedInUrl("")).toBeNull();
    expect(safeXUrl("@ana_ruiz")).toBe(XU);
    expect(safeXUrl("https://x.com@evil.example/a")).toBeNull();
  });

  it("opens a company or old /pub/ page an organizer saved, on LinkedIn's host only (T611)", () => {
    expect(safeLinkedInUrl("linkedin.com/company/acme/")).toBe("https://www.linkedin.com/company/acme");
    expect(safeLinkedInUrl("https://uk.linkedin.com/company/acme/about/?x=1")).toBe("https://www.linkedin.com/company/acme/about");
    expect(safeLinkedInUrl("https://www.linkedin.com/pub/ana-ruiz/1/2b/3c")).toBe("https://www.linkedin.com/pub/ana-ruiz/1/2b/3c");
    for (const bad of [
      "https://linkedin.com@evil.example/company/acme",
      "https://linkedin.com.evil.example/company/acme",
      "javascript:alert(1)//linkedin.com/company/acme",
      "https://www.linkedin.com/company/../in/x",
      "https://www.linkedin.com/company/",
      "https://www.linkedin.com/redir/redirect?url=https://evil.example",
      "https://www.linkedin.com/feed",
    ]) expect(safeLinkedInUrl(bad), bad).toBeNull();
    // Still not something an attendee can store or publish.
    expect(parseLinkedIn("linkedin.com/company/acme").ok).toBe(false);
    expect(publicSocial({ linkedin: "https://www.linkedin.com/company/acme" })).toBeUndefined();
  });

  it("publishes only valid links", () => {
    expect(publicSocial({ linkedin: LI, x: XU })).toEqual({ linkedin: LI, x: XU });
    expect(publicSocial({ linkedin: LI, x: "https://evil.example", github: "g" })).toEqual({ linkedin: LI });
    expect(publicSocial({ linkedin: "nope" })).toBeUndefined();
    expect(publicSocial(undefined)).toBeUndefined();
    expect(publicSocial("x")).toBeUndefined();
  });
});

describe("firestore.rules", () => {
  const rules = readFileSync(new URL("../../../firestore.rules", import.meta.url), "utf8");

  it("holds the same LinkedIn pattern", () => {
    expect(LINKEDIN_URL_SOURCE).not.toContain("\\");
    expect(rules).toContain(`.matches('${LINKEDIN_URL_SOURCE}')`);
  });

  it("holds the same X pattern", () => {
    expect(X_URL_SOURCE).not.toContain("\\");
    expect(rules).toContain(`.matches('${X_URL_SOURCE}')`);
  });

  it("holds the same size bound", () => {
    expect(rules).toMatch(new RegExp(`function isProfileLinkSize\\(v\\) \\{\\s*return v is string && v\\.size\\(\\) <= ${SOCIAL_URL_MAX};`));
  });
});

describe("long junk input (T615)", () => {
  // The old edge trim was quadratic: 32k characters took about 650 ms and
  // 200k about two minutes. Now the input is cut to SOCIAL_RAW_MAX first and
  // trimmed in one pass, so each call is bounded whatever arrives.
  const junk = (n: number) => [
    "x" + ",".repeat(n) + "x",
    "x" + " ".repeat(n) + "x",
    "<".repeat(n) + "x",
    "x" + ">".repeat(n),
    "https://www.linkedin.com/in/jane" + "/a".repeat(n / 2) + "!",
    "https://www.linkedin.com/in/jane?" + "a".repeat(n),
    "\u200b".repeat(n),
  ];

  it("parses a 200,000-character input in a few milliseconds", () => {
    const inputs = junk(200_000);
    const fns = [parseLinkedIn, parseX, safeLinkedInUrl, safeXUrl];
    // Warm up once, then time a fixed batch.
    for (const f of fns) for (const i of inputs) f(i);
    const start = performance.now();
    for (let round = 0; round < 5; round++) for (const f of fns) for (const i of inputs) f(i);
    const perCall = (performance.now() - start) / (5 * fns.length * inputs.length);
    // Generous for a loaded machine; the old code needed minutes per call.
    expect(perCall).toBeLessThan(20);
  });

  it("still reads a real link with a very long tracking query", () => {
    const url = "https://www.linkedin.com/in/ana-ruiz?lipi=" + "a".repeat(1800);
    expect(parseLinkedIn(url)).toEqual({ ok: true, value: "https://www.linkedin.com/in/ana-ruiz" });
    expect(parseLinkedIn("  " + url + ">,;")).toEqual({ ok: true, value: "https://www.linkedin.com/in/ana-ruiz" });
  });

  it("refuses what is cut short, and keeps empty input meaning no link", () => {
    expect(parseLinkedIn(" ".repeat(SOCIAL_RAW_MAX + 5) + "linkedin.com/in/ana-ruiz").ok).toBe(false);
    expect(parseLinkedIn(" ".repeat(500))).toEqual({ ok: true, value: null });
    expect(parseLinkedIn(" ".repeat(5000)).ok).toBe(false);
    expect(parseX(" ".repeat(5000)).ok).toBe(false);
    expect(parseX("  ")).toEqual({ ok: true, value: null });
    // As before T615: only plain whitespace counts as empty.
    expect(parseLinkedIn("\u200b\u200b")).toEqual({ ok: false, error: LINKEDIN_ERROR });
    expect(parseLinkedIn(",;")).toEqual({ ok: false, error: LINKEDIN_ERROR });
  });
});
