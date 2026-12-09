/**
 * Any emoji as a reaction (T505): the key in `{uid}__{key}`, and what counts
 * as one emoji. The rules hold the same pattern, pinned below.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  COMMUNITY_REACTIONS,
  legacyReactionDocId,
  legacyReactionEmoji,
  reactionDocEmoji,
  reactionDocId,
} from "./community.js";
import {
  REACTION_KEY_PATTERN,
  canonicalReactionEmoji,
  emojiFromKey,
  emojiKey,
  isReactionEmoji,
  reactionEmojiRulesPattern,
  reactionIdentity,
} from "./reaction-emoji.js";

/** Each shape of emoji sequence, with its key. */
const VECTORS: [string, string, string][] = [
  ["one code point", "👍", "1f44d"],
  ["BMP pictograph", "☕", "2615"],
  ["variation selector", "❤️", "2764-fe0f"],
  ["no variation selector", "❤", "2764"],
  ["skin tone", "👍🏽", "1f44d-1f3fd"],
  ["ZWJ", "👩‍💻", "1f469-200d-1f4bb"],
  ["ZWJ with tone", "👩🏿‍💻", "1f469-1f3ff-200d-1f4bb"],
  ["ZWJ with selectors", "🏳️‍⚧️", "1f3f3-fe0f-200d-26a7-fe0f"],
  ["family", "👨‍👩‍👧‍👦", "1f468-200d-1f469-200d-1f467-200d-1f466"],
  ["two tones", "🧑🏻‍🤝‍🧑🏼", "1f9d1-1f3fb-200d-1f91d-200d-1f9d1-1f3fc"],
  ["ten code points", "👩🏻‍❤️‍💋‍👨🏼", "1f469-1f3fb-200d-2764-fe0f-200d-1f48b-200d-1f468-1f3fc"],
  ["flag", "🇺🇸", "1f1fa-1f1f8"],
  ["tag flag", "🏴󠁧󠁢󠁳󠁣󠁴󠁿", "1f3f4-e0067-e0062-e0073-e0063-e0074-e007f"],
  ["keycap", "1️⃣", "31-fe0f-20e3"],
  ["keycap without selector", "#⃣", "23-20e3"],
  ["keycap star", "*️⃣", "2a-fe0f-20e3"],
  ["text symbol", "©️", "a9-fe0f"],
  ["newer emoji", "🫠", "1fae0"],
];

describe("emojiKey and emojiFromKey", () => {
  it.each(VECTORS)("%s", (_, emoji, key) => {
    expect(emojiKey(emoji)).toBe(key);
    expect(key).toMatch(REACTION_KEY_PATTERN);
    expect(emojiFromKey(key)).toBe(emoji);
    expect(isReactionEmoji(emoji)).toBe(true);
  });

  it("refuses keys that are not lowercase hex code points", () => {
    for (const k of ["", "1F44D", "1f44d-", "-1f44d", "1f44d--1", "1234567", "g", "1-2-3-4-5-6-7-8-9-a-b"]) {
      expect(emojiFromKey(k), k).toBeUndefined();
    }
    // In range for the pattern but not a code point: surrogates, past U+10FFFF.
    expect(emojiFromKey("d83d")).toBeUndefined();
    expect(emojiFromKey("110000")).toBeUndefined();
  });
});

describe("isReactionEmoji", () => {
  it("refuses text and more than one emoji", () => {
    for (const s of [
      "", "a", "hello", "1", "#", " ", "👍 ", " 👍", "👍👍", "🇺🇸🇬🇧", "ok👍", "👍ok", "🄰", "🇦", "❶",
      "‍", "👍‍", "\u{1F3F4}\u{E0067}", "1⃣⃣", "Ａ", "<b>", "‮",
    ]) {
      expect(isReactionEmoji(s), JSON.stringify(s)).toBe(false);
    }
    expect(isReactionEmoji(1)).toBe(false);
    expect(isReactionEmoji(null)).toBe(false);
  });

  it("refuses more than ten code points", () => {
    expect(isReactionEmoji(Array(6).fill("😀").join("‍"))).toBe(false); // 11
    expect(isReactionEmoji(Array(5).fill("😀").join("‍"))).toBe(true); // 9
  });

  it("accepts every fully-qualified emoji Unicode lists, and round-trips its key", async () => {
    const groups = JSON.parse(
      readFileSync(new URL("../../../node_modules/unicode-emoji-json/data-by-group.json", import.meta.url), "utf8"),
    ) as { emojis: { emoji: string; skin_tone_support: boolean }[] }[];
    let n = 0;
    for (const g of groups) {
      for (const e of g.emojis) {
        expect(isReactionEmoji(e.emoji), e.emoji).toBe(true);
        expect(emojiFromKey(emojiKey(e.emoji))).toBe(e.emoji);
        n++;
      }
    }
    expect(n).toBeGreaterThan(1800);
  });

  it("accepts the whole build 4 list", () => {
    for (const r of COMMUNITY_REACTIONS) expect(isReactionEmoji(r.emoji), r.key).toBe(true);
  });
});

describe("canonicalReactionEmoji and reactionIdentity", () => {
  it("drops a variation selector a picker put after a skin tone", () => {
    expect(canonicalReactionEmoji("☝\u{1F3FB}️")).toBe("☝\u{1F3FB}");
    expect(isReactionEmoji("☝\u{1F3FB}️")).toBe(false);
    expect(isReactionEmoji(canonicalReactionEmoji("☝\u{1F3FB}️"))).toBe(true);
    expect(canonicalReactionEmoji("❤️")).toBe("❤️");
  });

  it("treats an emoji with and without its variation selector as the same", () => {
    expect(reactionIdentity("❤️")).toBe(reactionIdentity("❤"));
    expect(reactionIdentity("👍")).not.toBe(reactionIdentity("👍🏽"));
  });
});

describe("reaction document ids", () => {
  it("builds the build 5 id from the code points", () => {
    expect(reactionDocId("u1", "👍")).toBe("u1__1f44d");
    expect(reactionDocId("u1", "👩‍💻")).toBe("u1__1f469-200d-1f4bb");
    expect(reactionDocId("u1", "💩")).toBe("u1__1f4a9");
    expect(reactionDocId("u1", "hi")).toBeUndefined();
  });

  it("keeps build 4's ids for the old list", () => {
    expect(legacyReactionDocId("u1", "👍")).toBe("u1__thumbsup");
    expect(legacyReactionEmoji("heart")).toBe("❤️");
    expect(legacyReactionEmoji("1f44d")).toBeUndefined();
  });

  it("reads the emoji a document stands for, in all three shapes", () => {
    // Build 5: the key must spell the emoji.
    expect(reactionDocEmoji("u1__1f44d", "👍")).toBe("👍");
    expect(reactionDocEmoji("u1__1f984", "👍")).toBeUndefined();
    expect(reactionDocEmoji("u1__1f44d", "hello")).toBeUndefined();
    // Build 4: the name decides, whatever the field says.
    expect(reactionDocEmoji("u1__heart", "❤️")).toBe("❤️");
    expect(reactionDocEmoji("u1__heart", undefined)).toBe("❤️");
    expect(reactionDocEmoji("u1__nope", "👍")).toBeUndefined();
    // Before T498: a bare uid is a thumb.
    expect(reactionDocEmoji("u1", undefined)).toBe("👍");
    expect(reactionDocEmoji("u1", "🎉")).toBe("🎉");
    expect(reactionDocEmoji("u1", "text")).toBe("👍");
  });
});

describe("firestore.rules", () => {
  it("holds the same emoji pattern", () => {
    const rules = readFileSync(new URL("../../../firestore.rules", import.meta.url), "utf8");
    const m = /function reactionEmojiPattern\(\) \{\s*return '([^']*)';/.exec(rules);
    expect(m, "firestore.rules defines reactionEmojiPattern()").not.toBeNull();
    expect(m![1]).toBe(reactionEmojiRulesPattern());
  });

  it("holds the same key pattern", () => {
    const rules = readFileSync(new URL("../../../firestore.rules", import.meta.url), "utf8");
    expect(rules).toContain(`.matches('${REACTION_KEY_PATTERN.source}')`);
  });
});
