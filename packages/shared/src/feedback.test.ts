import { describe, expect, it } from "vitest";

import { EVENT_ID } from "./event.js";
import {
  FEEDBACK_COMMENT_MAX,
  FEEDBACK_DAILY_MAX,
  FEEDBACK_MIN_GAP_MS,
  FEEDBACK_WINDOW_MS,
  FEEDBACK_DEMO_LIMITS,
  FEEDBACK_DEMO_MAX,
  FEEDBACK_DEMO_WINDOW_MS,
  feedbackLimitsFor,
  feedbackLimitDecision,
  buildFeedbackPayload,
  feedbackDeviceLabel,
  feedbackImagePath,
  feedbackVersionLabel,
  isFeedbackStatus,
  type FeedbackInput,
} from "./feedback.js";

const ID = "AbCdEfGhIjKlMnOpQrSt";
const base: FeedbackInput = {
  id: ID,
  uid: "u1",
  comment: "  The button is cut off.  ",
  screen: "/agenda/s1",
  deviceModel: "iPhone 17 Pro",
  os: "ios",
  osVersion: "27.0",
  appVersion: "1.0.0",
  buildNumber: "3",
};

describe("buildFeedbackPayload", () => {
  it("builds exactly the keys the rules allow, with status new", () => {
    const p = buildFeedbackPayload(base);
    expect(Object.keys(p).sort()).toEqual(
      ["appVersion", "buildNumber", "comment", "deviceModel", "eventId", "imagePath", "os", "osVersion", "screen", "status", "uid"],
    );
    expect(p).toMatchObject({
      eventId: EVENT_ID,
      uid: "u1",
      comment: "The button is cut off.",
      screen: "/agenda/s1",
      os: "ios",
      status: "new",
      imagePath: `feedback/u1/${ID}.png`,
    });
  });

  it("turns numbers into strings: Android's API level, a versionCode", () => {
    const p = buildFeedbackPayload({ ...base, os: "android", osVersion: 15, buildNumber: 3 });
    expect(p.osVersion).toBe("15");
    expect(p.buildNumber).toBe("3");
  });

  it("fills missing device facts with empty strings and the screen with /", () => {
    const p = buildFeedbackPayload({ ...base, deviceModel: null, osVersion: undefined, appVersion: null, buildNumber: null, screen: "" });
    expect(p).toMatchObject({ deviceModel: "", osVersion: "", appVersion: "", buildNumber: "", screen: "/" });
  });

  it("keeps newlines in the comment and strips other control characters", () => {
    const p = buildFeedbackPayload({ ...base, comment: "line one\r\nline two\u0000\u0007" });
    expect(p.comment).toBe("line one\nline two");
  });

  it("caps the comment at the limit without splitting an emoji", () => {
    expect(buildFeedbackPayload({ ...base, comment: "x".repeat(5000) }).comment).toHaveLength(FEEDBACK_COMMENT_MAX);
    const emoji = buildFeedbackPayload({ ...base, comment: "a" + "😀".repeat(2000) }).comment;
    expect(emoji.length).toBeLessThanOrEqual(FEEDBACK_COMMENT_MAX);
    expect(emoji).not.toMatch(/[\uD800-\uDBFF]$/);
  });

  it("caps the other fields", () => {
    const p = buildFeedbackPayload({ ...base, screen: "/" + "a".repeat(500), deviceModel: "m".repeat(500), appVersion: "9".repeat(99) });
    expect(p.screen.length).toBe(200);
    expect(p.deviceModel.length).toBe(100);
    expect(p.appVersion.length).toBe(40);
  });

  it("refuses a bad id, no uid and an OS other than iOS or Android", () => {
    expect(() => buildFeedbackPayload({ ...base, id: "short" })).toThrow();
    expect(() => buildFeedbackPayload({ ...base, id: "../../etc/passwd/xxxx" })).toThrow();
    expect(() => buildFeedbackPayload({ ...base, uid: "" })).toThrow();
    expect(() => buildFeedbackPayload({ ...base, os: "web" })).toThrow();
  });
});

describe("labels", () => {
  it("names the device and the version the way the dashboard shows them", () => {
    expect(feedbackDeviceLabel({ deviceModel: "Pixel 9", os: "android", osVersion: "15" })).toBe("Pixel 9, Android 15");
    expect(feedbackDeviceLabel({ deviceModel: "", os: "ios", osVersion: "27.0" })).toBe("iOS 27.0");
    expect(feedbackVersionLabel({ appVersion: "1.0.0", buildNumber: "3" })).toBe("1.0.0 (3)");
    expect(feedbackVersionLabel({ appVersion: "1.0.0", buildNumber: "" })).toBe("1.0.0");
    expect(feedbackVersionLabel({ appVersion: "", buildNumber: "" })).toBe("");
  });

  it("knows its statuses and its image path", () => {
    expect(isFeedbackStatus("new")).toBe(true);
    expect(isFeedbackStatus("done")).toBe(true);
    expect(isFeedbackStatus("open")).toBe(false);
    expect(feedbackImagePath("u", ID)).toBe(`feedback/u/${ID}.png`);
  });
});

describe("feedbackLimitDecision", () => {
  const H = 60 * 60 * 1000;
  it("lets the first one through and starts a day", () => {
    expect(feedbackLimitDecision(null, 1000)).toEqual({ ok: true, resetWindow: true, count: 1 });
  });
  it("asks for 30 seconds between sends", () => {
    const prev = { lastAtMs: 0, windowStartMs: 0, count: 1 };
    expect(feedbackLimitDecision(prev, FEEDBACK_MIN_GAP_MS)).toMatchObject({ ok: false, reason: "wait" });
    expect(feedbackLimitDecision(prev, FEEDBACK_MIN_GAP_MS + 1)).toEqual({ ok: true, resetWindow: false, count: 2 });
  });
  it("stops at 20 in a day and starts again when the day is over", () => {
    const prev = { lastAtMs: 5 * H, windowStartMs: 0, count: FEEDBACK_DAILY_MAX };
    expect(feedbackLimitDecision(prev, 6 * H)).toEqual({ ok: false, reason: "daily", retryAtMs: FEEDBACK_WINDOW_MS });
    expect(feedbackLimitDecision(prev, FEEDBACK_WINDOW_MS)).toEqual({ ok: true, resetWindow: true, count: 1 });
    expect(feedbackLimitDecision({ ...prev, count: 19 }, 6 * H)).toEqual({ ok: true, resetWindow: false, count: 20 });
  });
});

describe("feedbackLimitDecision for the shared demo login (T512)", () => {
  const M = 60 * 1000;
  it("picks the policy by account", () => {
    expect(feedbackLimitsFor(true)).toBe(FEEDBACK_DEMO_LIMITS);
    expect(feedbackLimitsFor(false).max).toBe(FEEDBACK_DAILY_MAX);
  });
  it("needs no gap: two testers may send a second apart", () => {
    const prev = { lastAtMs: 10 * M, windowStartMs: 0, count: 1 };
    expect(feedbackLimitDecision(prev, 10 * M + 1000, FEEDBACK_DEMO_LIMITS)).toEqual({ ok: true, resetWindow: false, count: 2 });
    expect(feedbackLimitDecision(prev, 10 * M, FEEDBACK_DEMO_LIMITS)).toMatchObject({ ok: false, reason: "wait" });
  });
  it("stops at 60 in an hour and starts again after it", () => {
    const prev = { lastAtMs: 50 * M, windowStartMs: 0, count: FEEDBACK_DEMO_MAX };
    expect(feedbackLimitDecision(prev, 51 * M, FEEDBACK_DEMO_LIMITS)).toEqual({ ok: false, reason: "daily", retryAtMs: FEEDBACK_DEMO_WINDOW_MS });
    expect(feedbackLimitDecision({ ...prev, count: 59 }, 51 * M, FEEDBACK_DEMO_LIMITS)).toEqual({ ok: true, resetWindow: false, count: 60 });
    expect(feedbackLimitDecision(prev, FEEDBACK_DEMO_WINDOW_MS, FEEDBACK_DEMO_LIMITS)).toEqual({ ok: true, resetWindow: true, count: 1 });
  });
});
