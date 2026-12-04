/**
 * In-app feedback (T481): the limits and the document the app writes.
 *
 * Shared because three places must agree on them: the app builds the
 * document, `firestore.rules` and `storage.rules` refuse anything else, and
 * the dashboard reads it back. The rules cannot import this file, so the
 * numbers are repeated there; `tests/rules/feedback.test.ts` checks the two
 * against each other at the boundaries.
 */
import { EVENT_ID } from "./event.js";
import type { FeedbackDoc, FeedbackStatus } from "./models.js";

export const FEEDBACK_COMMENT_MAX = 2000;
export const FEEDBACK_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const FEEDBACK_SCREEN_MAX = 200;
export const FEEDBACK_DEVICE_MAX = 100;
export const FEEDBACK_VERSION_MAX = 40;
export const FEEDBACK_STATUSES: readonly FeedbackStatus[] = ["new", "done"];
/** The per-attendee cap. `firestore.rules` holds the same numbers. */
export const FEEDBACK_MIN_GAP_MS = 30_000;
export const FEEDBACK_DAILY_MAX = 20;
export const FEEDBACK_WINDOW_MS = 24 * 60 * 60 * 1000;

/** A Firestore auto id: 20 letters and digits. The image is named after it. */
export const FEEDBACK_ID_PATTERN = /^[A-Za-z0-9]{20}$/;

export function feedbackImagePath(uid: string, id: string): string {
  return `feedback/${uid}/${id}.png`;
}

export function isFeedbackStatus(v: unknown): v is FeedbackStatus {
  return v === "new" || v === "done";
}

export interface FeedbackInput {
  id: string;
  uid: string;
  comment: string;
  screen: string | null | undefined;
  deviceModel: string | null | undefined;
  os: string;
  osVersion: string | number | null | undefined;
  appVersion: string | null | undefined;
  buildNumber: string | number | null | undefined;
}

/** Trim, drop control characters except newlines and tabs, and cap at `max` code points. */
function clip(value: unknown, max: number, keepNewlines = false): string {
  if (value === null || value === undefined) return "";
  let s = String(value);
  s = keepNewlines
    ? s.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "")
    : s.replace(/[\u0000-\u001F\u007F]/g, " ");
  s = s.trim();
  // Cut on code points, never inside a surrogate pair. The rules count UTF-16
  // units, which is at least the code point count, so check the units too.
  const points = Array.from(s);
  let out = points.length > max ? points.slice(0, max).join("") : s;
  while (out.length > max) out = Array.from(out).slice(0, -1).join("");
  return out.trim();
}

/**
 * The `feedback/{id}` document, less `createdAt`, which the caller sets to
 * the server time (`serverTimestamp()`), as the rules require.
 *
 * Throws only for what the attendee cannot fix and the rules would refuse
 * anyway: a malformed id, no uid, or an OS other than iOS and Android.
 */
export function buildFeedbackPayload(input: FeedbackInput): Omit<FeedbackDoc, "createdAt"> {
  if (!FEEDBACK_ID_PATTERN.test(input.id)) throw new Error("Feedback id must be a 20-character auto id.");
  if (!input.uid || input.uid.length > 128) throw new Error("Feedback needs a signed-in user.");
  if (input.os !== "ios" && input.os !== "android") throw new Error(`Feedback is only sent from iOS or Android, not ${input.os}.`);
  return {
    eventId: EVENT_ID,
    uid: input.uid,
    comment: clip(input.comment, FEEDBACK_COMMENT_MAX, true),
    screen: clip(input.screen, FEEDBACK_SCREEN_MAX) || "/",
    deviceModel: clip(input.deviceModel, FEEDBACK_DEVICE_MAX),
    os: input.os,
    osVersion: clip(input.osVersion, FEEDBACK_VERSION_MAX),
    appVersion: clip(input.appVersion, FEEDBACK_VERSION_MAX),
    buildNumber: clip(input.buildNumber, FEEDBACK_VERSION_MAX),
    imagePath: feedbackImagePath(input.uid, input.id),
    status: "new",
  };
}

/** "iPhone 17 Pro, iOS 27.0" for the dashboard. */
export function feedbackDeviceLabel(d: Pick<FeedbackDoc, "deviceModel" | "os" | "osVersion">): string {
  const os = `${d.os === "ios" ? "iOS" : d.os === "android" ? "Android" : d.os} ${d.osVersion}`.trim();
  return d.deviceModel ? `${d.deviceModel}, ${os}` : os;
}

/** "1.0.0 (3)". */
export function feedbackVersionLabel(d: Pick<FeedbackDoc, "appVersion" | "buildNumber">): string {
  if (!d.appVersion && !d.buildNumber) return "";
  return d.buildNumber ? `${d.appVersion || "?"} (${d.buildNumber})` : d.appVersion;
}

/** The fields of `feedbackLimits/{uid}` that decide, as epoch ms. */
export interface FeedbackLimitState {
  lastAtMs: number;
  windowStartMs: number;
  count: number;
}

export type FeedbackLimitDecision =
  | { ok: true; resetWindow: boolean; count: number }
  | { ok: false; reason: "wait" | "daily"; retryAtMs: number };

/**
 * May this attendee send now, and what should the limit document say if so.
 * The same arithmetic as the `feedbackLimits` rule, so the app can say why
 * before the rules refuse. `resetWindow` means a new day starts now (count 1);
 * otherwise `windowStart` is kept and `count` goes up by one.
 */
export function feedbackLimitDecision(prev: FeedbackLimitState | null, nowMs: number): FeedbackLimitDecision {
  if (!prev) return { ok: true, resetWindow: true, count: 1 };
  if (nowMs <= prev.lastAtMs + FEEDBACK_MIN_GAP_MS) {
    return { ok: false, reason: "wait", retryAtMs: prev.lastAtMs + FEEDBACK_MIN_GAP_MS + 1 };
  }
  if (nowMs >= prev.windowStartMs + FEEDBACK_WINDOW_MS) return { ok: true, resetWindow: true, count: 1 };
  if (prev.count >= FEEDBACK_DAILY_MAX) {
    return { ok: false, reason: "daily", retryAtMs: prev.windowStartMs + FEEDBACK_WINDOW_MS };
  }
  return { ok: true, resetWindow: false, count: prev.count + 1 };
}
