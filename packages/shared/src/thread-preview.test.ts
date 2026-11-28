import { describe, expect, it } from "vitest";

import { THREAD_PREVIEW_MAX, threadPreview } from "./collections.js";

const FAMILY = "👨‍👩‍👧‍👦"; // 4 people joined by 3 ZWJ: 11 UTF-16 units
const THUMB = "👍🏽"; // thumbs up + skin tone: 4 units
const FLAG_FR = "🇫🇷"; // two regional indicators: 4 units
const SCOTLAND = "🏴󠁧󠁢󠁳󠁣󠁴󠁿"; // black flag + tag characters: 14 units

/** The T460 gate's bodies, and the ones T461 added. All must make a valid preview. */
const CASES: Record<string, string> = {
  "80 a + 60 emoji": "a".repeat(80) + "😀".repeat(60),
  "79 a + 61 emoji": "a".repeat(79) + "😀".repeat(61),
  "101 emoji": "😀".repeat(101),
  "Great talk + 64 spaced emoji": "Great talk! " + "😀 ".repeat(64),
  "ZWJ family across the cut": "a".repeat(135) + FAMILY + " after",
  "skin tone across the cut": "a".repeat(137) + THUMB + " after",
  "flags across the cut": "a".repeat(137) + FLAG_FR + FLAG_FR + " after",
  "flags at odd offset": "a".repeat(138) + FLAG_FR.repeat(5),
  "subdivision flag across the cut": "a".repeat(130) + SCOTLAND + " after",
  "all families": FAMILY.repeat(30),
  "combining accent at the cut": "a".repeat(139) + "é" + "z".repeat(10),
};

/** No unpaired surrogate anywhere, in particular not at the end. */
const wellFormed = (s: string) => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);

describe("threadPreview", () => {
  for (const [name, body] of Object.entries(CASES)) {
    it(`${name}: a prefix, at most ${THREAD_PREVIEW_MAX} UTF-16 units, well formed`, () => {
      const p = threadPreview(body);
      expect(body.startsWith(p)).toBe(true);
      expect(p.length).toBeLessThanOrEqual(THREAD_PREVIEW_MAX);
      // The rules cap is 200 UTF-16 units; this is the property the gate failed.
      expect(p.length).toBeLessThanOrEqual(200);
      expect(wellFormed(p)).toBe(true);
      expect(p.length).toBeGreaterThan(THREAD_PREVIEW_MAX - 15);
    });
  }

  it("returns a short body unchanged", () => {
    expect(threadPreview("Coffee at ten?")).toBe("Coffee at ten?");
    expect(threadPreview("")).toBe("");
    expect(threadPreview("a".repeat(140))).toBe("a".repeat(140));
  });

  it("cuts plain text at exactly 140", () => {
    expect(threadPreview("a".repeat(500))).toBe("a".repeat(140));
  });

  it("never splits a surrogate pair", () => {
    // 139 + 2 would end mid-emoji at 140; it backs off to 139.
    expect(threadPreview("a".repeat(139) + "😀😀")).toBe("a".repeat(139));
  });

  it("drops a whole ZWJ family rather than part of it", () => {
    expect(threadPreview(CASES["ZWJ family across the cut"])).toBe("a".repeat(135));
  });

  it("keeps a face with its skin tone, or neither", () => {
    expect(threadPreview("a".repeat(136) + THUMB + "zz")).toBe("a".repeat(136) + THUMB);
    expect(threadPreview(CASES["skin tone across the cut"])).toBe("a".repeat(137));
  });

  it("pairs regional indicators into flags", () => {
    expect(threadPreview(CASES["flags across the cut"])).toBe("a".repeat(137));
    expect(threadPreview("a".repeat(136) + FLAG_FR + FLAG_FR)).toBe("a".repeat(136) + FLAG_FR);
    expect(threadPreview(CASES["flags at odd offset"])).toBe("a".repeat(138));
  });

  it("keeps a subdivision flag whole", () => {
    expect(threadPreview(CASES["subdivision flag across the cut"])).toBe("a".repeat(130));
  });

  it("keeps a combining accent with its letter", () => {
    expect(threadPreview(CASES["combining accent at the cut"])).toBe("a".repeat(139));
  });

  it("falls back to whole code points for one character longer than the budget", () => {
    const zalgo = "a" + "́".repeat(300);
    const p = threadPreview(zalgo);
    expect(zalgo.startsWith(p)).toBe(true);
    expect(p.length).toBe(140);
  });
});

