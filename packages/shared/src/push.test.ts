import { describe, expect, it } from "vitest";

import {
  apnsAlertPayload,
  apnsVerdict,
  clip,
  fcmVerdict,
  isDeviceId,
  isPushToken,
  safeHref,
  wantsPush,
} from "./push.js";

describe("wantsPush", () => {
  it("is on unless the category is explicitly off", () => {
    expect(wantsPush(undefined, "announcements")).toBe(true);
    expect(wantsPush({}, "meetings")).toBe(true);
    expect(wantsPush({ messages: false }, "messages")).toBe(false);
    expect(wantsPush({ messages: false }, "announcements")).toBe(true);
  });

  it("reads schedule changes from the older sessionReminders key", () => {
    expect(wantsPush({ sessionReminders: false }, "schedule")).toBe(false);
    expect(wantsPush({ announcements: false }, "schedule")).toBe(true);
  });
});

describe("token and device id shapes", () => {
  const apns = "a".repeat(64);
  it("accepts real shapes", () => {
    expect(isPushToken("apns", apns)).toBe(true);
    expect(isPushToken("apns", "0123456789abcdef".repeat(10))).toBe(true);
    expect(isPushToken("fcm", "dQw4w9WgXcQ:APA91bH-example_token.value")).toBe(true);
    expect(isDeviceId("k9X2_abc-DEF")).toBe(true);
  });
  it("refuses the rest", () => {
    expect(isPushToken("apns", apns.toUpperCase())).toBe(false);
    expect(isPushToken("apns", "a".repeat(63))).toBe(false);
    expect(isPushToken("apns", "a".repeat(201))).toBe(false);
    expect(isPushToken("apns", 42)).toBe(false);
    expect(isPushToken("fcm", "has space in it but long enough")).toBe(false);
    expect(isDeviceId("short")).toBe(false);
    expect(isDeviceId("../../users/x")).toBe(false);
  });
});

describe("safeHref", () => {
  it("passes the in-app paths a push links to", () => {
    for (const h of [
      "/agenda/s_123",
      "/messages/a_b",
      "/community/announcements",
      "/community/announcements?id=abc",
      "/me",
    ]) {
      expect(safeHref(h)).toBe(h);
    }
  });
  it("refuses anything that leaves the app or climbs out", () => {
    for (const h of [
      "https://evil.example",
      "//evil.example/agenda",
      "kgc://agenda/1",
      "/agenda/../login",
      "/login",
      "/agenda/a b",
      "",
      null,
      42,
    ]) {
      expect(safeHref(h)).toBeNull();
    }
  });
});

describe("apnsAlertPayload", () => {
  it("puts the alert under aps and the link beside it", () => {
    const p = apnsAlertPayload({
      category: "schedule",
      title: "Keynote",
      body: "Keynote moved to Hall B.",
      href: "/agenda/s1",
      group: "agenda",
    }) as { aps: Record<string, unknown>; body: { href: string; category: string } };
    expect(p.aps).toEqual({
      alert: { title: "Keynote", body: "Keynote moved to Hall B." },
      sound: "default",
      "thread-id": "agenda",
    });
    expect(p.body).toEqual({ href: "/agenda/s1", category: "schedule" });
  });

  it("stays well inside the 4 KB APNs limit with long text", () => {
    const p = apnsAlertPayload({
      category: "announcements",
      title: "T".repeat(5000),
      body: "word ".repeat(5000),
      href: "/community/announcements",
    });
    expect(Buffer.byteLength(JSON.stringify(p))).toBeLessThan(4096);
  });
});

describe("clip", () => {
  it("cuts on a word with an ellipsis", () => {
    expect(clip("alpha beta gamma delta", 15)).toBe("alpha beta…");
    expect(clip("abcdefghijklmnop", 8)).toBe("abcdefg…");
    expect(clip("  short  ", 12)).toBe("short");
  });
});

describe("verdicts", () => {
  it("deletes only when the app is gone", () => {
    expect(apnsVerdict(200)).toBe("sent");
    expect(apnsVerdict(410, "Unregistered")).toBe("dead");
    expect(apnsVerdict(410, "ExpiredToken")).toBe("dead");
    expect(apnsVerdict(400, "BadDeviceToken")).toBe("wrong-env");
    expect(apnsVerdict(400, "DeviceTokenNotForTopic")).toBe("dead");
    expect(apnsVerdict(403, "InvalidProviderToken")).toBe("failed");
    expect(apnsVerdict(429, "TooManyRequests")).toBe("retry");
    expect(apnsVerdict(503)).toBe("retry");
    expect(fcmVerdict(undefined)).toBe("sent");
    expect(fcmVerdict("messaging/registration-token-not-registered")).toBe("dead");
    expect(fcmVerdict("messaging/invalid-argument")).toBe("failed");
  });
});
