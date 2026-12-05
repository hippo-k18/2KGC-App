/**
 * The community board's shared vocabulary.
 *
 * `replyIsVisible` is the second filter over a hidden reply, not the only one:
 * `firestore.rules` refuses an attendee any reply query that does not carry
 * `where('status', '==', 'visible')`, and refuses a `get` of a hidden reply.
 * This one still runs for readers that bypass the rules, the dashboard's
 * Admin SDK among them. The cases below are the ones that matter — a reply
 * written before the field existed, and a reply an organizer has hidden.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  COMMUNITY_REACTIONS,
  QUICK_REACTIONS,
  communityCategoryLabel,
  reactionDocId,
  reactionKeysRulesMap,
  replyIsVisible,
} from "./community.js";

describe("replyIsVisible", () => {
  it("keeps a reply written before the status field existed", () => {
    expect(replyIsVisible({})).toBe(true);
    expect(replyIsVisible({ status: undefined })).toBe(true);
  });

  it("keeps a visible reply and drops a hidden one", () => {
    expect(replyIsVisible({ status: "visible" })).toBe(true);
    expect(replyIsVisible({ status: "hidden" })).toBe(false);
  });

  /**
   * Anything that is not "visible" and not absent is treated as hidden, which
   * is the safe direction: a status nobody has taught this function about is a
   * moderation decision it has not learned to honour yet.
   */
  it("drops a status it does not recognise rather than showing it anyway", () => {
    expect(replyIsVisible({ status: "removed" })).toBe(false);
  });
});

describe("communityCategoryLabel", () => {
  it("prints the word an attendee chose under, and falls back to the id", () => {
    expect(communityCategoryLabel("ride-share")).toBe("Travel");
    expect(communityCategoryLabel("something-else")).toBe("something-else");
  });
});

describe("COMMUNITY_REACTIONS", () => {
  it("is the map firestore.rules enforces", () => {
    const rules = readFileSync(new URL("../../../firestore.rules", import.meta.url), "utf8");
    const m = /function reactionKeys\(\) \{\s*return (\{[^}]*\});/.exec(rules);
    expect(m, "firestore.rules defines reactionKeys()").not.toBeNull();
    expect(m![1]).toBe(reactionKeysRulesMap());
  });

  it("has unique emoji and unique id-safe keys", () => {
    const emoji = COMMUNITY_REACTIONS.map((r) => r.emoji);
    const keys = COMMUNITY_REACTIONS.map((r) => r.key);
    expect(new Set(emoji).size).toBe(emoji.length);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of keys) {
      expect(k).toMatch(/^[a-z0-9_]+$/);
      expect(k).not.toContain("__");
    }
    for (const e of emoji) expect(e).not.toContain("'");
  });

  it("has a quick row of six", () => {
    expect(QUICK_REACTIONS.map((r) => r.emoji)).toEqual(["👍", "❤️", "😂", "🎉", "🤔", "👀"]);
  });

  it("builds the per-person per-emoji id, and refuses an emoji not on the list", () => {
    expect(reactionDocId("u1", "👍")).toBe("u1__thumbsup");
    expect(reactionDocId("u1", "❤️")).toBe("u1__heart");
    expect(reactionDocId("u1", "💩")).toBeUndefined();
  });
});
