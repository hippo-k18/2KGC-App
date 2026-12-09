/**
 * Tools › Moderator Tools › App Feedback (T481): the rules, with no Firestore
 * or Storage in them so they can be tested. The store is `app-feedback.ts`,
 * the screen `app/(dash)/tools/moderator-tools/app-feedback/`.
 *
 * What an attendee sent from the phone app with the three-finger long press:
 * a marked-up screenshot, a comment, and where they were. The attendee writes
 * `feedback/{id}` and the PNG at `feedback/{uid}/{id}.png`; the dashboard only
 * reads them and moves `status` between `new` and `done`.
 */
import {
  FEEDBACK_ID_PATTERN,
  cleanFeedbackName,
  FEEDBACK_STATUSES,
  feedbackDeviceLabel,
  feedbackImagePath,
  feedbackVersionLabel,
  isFeedbackStatus,
  type FeedbackStatus,
  type TeamRole,
} from '@kgc/shared';
import { canOpen } from './team-core';

/** The screen, as `canOpen` and the rail know it. */
export const APP_FEEDBACK_NAV_PATH = 'tools/moderator-tools/app-feedback';
export const APP_FEEDBACK_PATH = `/${APP_FEEDBACK_NAV_PATH}`;

/**
 * The policy the full image is served with: nothing may load or run, and the
 * framing rule the rest of the dashboard sends. Set on the route and again in
 * `next.config.ts`, after the global rule, so it is the one that arrives.
 */
export const IMAGE_CSP = "default-src 'none'; sandbox; frame-ancestors 'self'";
/** The route pattern `next.config.ts` applies `IMAGE_CSP` to. */
export const IMAGE_ROUTE_SOURCE = '/tools/moderator-tools/app-feedback/:id/image';

export const STATUS_LABEL: Record<FeedbackStatus, string> = { new: 'New', done: 'Done' };
export const STATUSES = FEEDBACK_STATUSES;

/** A Firestore auto id, which the image is named after. */
export function isFeedbackId(id: unknown): id is string {
  return typeof id === 'string' && FEEDBACK_ID_PATTERN.test(id);
}

/** The status filter from the address bar, or undefined for all. */
export function parseFeedbackFilter(raw: string | string[] | undefined): FeedbackStatus | undefined {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return isFeedbackStatus(v) ? v : undefined;
}

/** The page number from the address bar, 1 when it is missing or nonsense. */
export function parsePage(raw: string | string[] | undefined): number {
  const n = Number(Array.isArray(raw) ? raw[0] : raw);
  return Number.isInteger(n) && n > 1 ? n : 1;
}

/** Where the status buttons send the organizer back to: the same tab and page. */
export function listHref(status: FeedbackStatus | undefined, page = 1): string {
  const q = new URLSearchParams();
  if (status) q.set('status', status);
  if (page > 1) q.set('page', String(page));
  const s = q.toString();
  return s ? `${APP_FEEDBACK_PATH}?${s}` : APP_FEEDBACK_PATH;
}

export function imageHref(id: string): string {
  return `${APP_FEEDBACK_PATH}/${id}/image`;
}

/**
 * Who may open the screen and its images: signed in, and holding a role that
 * opens it (owners only today: no team role covers `tools`). The image route
 * answers with these codes.
 */
export function feedbackAccess(roles: readonly TeamRole[] | null): 200 | 401 | 403 {
  if (!roles) return 401;
  return canOpen(roles, APP_FEEDBACK_NAV_PATH) ? 200 : 403;
}

/** The only path an image may be read from: the one the rules let the sender write. */
export function expectedImagePath(id: string, uid: unknown, imagePath: unknown): string | null {
  if (!isFeedbackId(id) || typeof uid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(uid)) return null;
  const path = feedbackImagePath(uid, id);
  return imagePath === path ? path : null;
}

export const UNKNOWN_SENDER = 'Unknown attendee';

/** A name from `users/{uid}`, else `directory/{uid}`, else "Unknown attendee". */
export function senderName(user: { name?: unknown } | undefined, directory: { name?: unknown } | undefined): string {
  for (const d of [user, directory]) {
    const name = typeof d?.name === 'string' ? d.name.trim() : '';
    if (name) return name;
  }
  return UNKNOWN_SENDER;
}

/** One report as the screen shows it. Times are epoch ms. */
export interface FeedbackRow {
  id: string;
  uid: string;
  sender: string;
  comment: string;
  screen: string;
  device: string;
  version: string;
  status: FeedbackStatus;
  createdAtMs: number;
  updatedBy?: string;
  /** False when none was sent (the demo login, T512): the screen shows "No screenshot" without asking. */
  hasImage: boolean;
  /**
   * From the Demo Conference project (T522), not live. Shown marked "Demo
   * event", read-only: no status button (that action writes the live store)
   * and no screenshot (the image route reads the live bucket).
   */
  demo?: true;
}

const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

/**
 * Who sent it, as the From column says it. Only the shared demo login sends
 * without a screenshot (the rules pin that), and every tester uses it, so its
 * feedback shows the name the tester typed, marked as the demo account (T512).
 */
export function feedbackSender(d: Record<string, unknown>, profileName: string): string {
  if (d.imagePath !== '') return profileName;
  const typed = typeof d.senderName === 'string' ? cleanFeedbackName(d.senderName) : '';
  return typed ? `${typed} (demo account)` : 'Demo account';
}

/** A stored document, read defensively: the app writes it, so any field may be odd. */
export function toFeedbackRow(id: string, d: Record<string, unknown>, sender: string, createdAtMs: number): FeedbackRow {
  const os = d.os === 'ios' || d.os === 'android' ? d.os : 'ios';
  return {
    id,
    uid: str(d.uid),
    sender: feedbackSender(d, sender),
    hasImage: d.imagePath !== '',
    comment: str(d.comment),
    screen: str(d.screen) || '/',
    device: feedbackDeviceLabel({ deviceModel: str(d.deviceModel), os, osVersion: str(d.osVersion) }),
    version: feedbackVersionLabel({ appVersion: str(d.appVersion), buildNumber: str(d.buildNumber) }),
    status: isFeedbackStatus(d.status) ? d.status : 'new',
    createdAtMs,
    ...(typeof d.updatedBy === 'string' ? { updatedBy: d.updatedBy } : {}),
  };
}

export function countByStatus(rows: readonly Pick<FeedbackRow, 'status'>[]): Record<FeedbackStatus, number> {
  const counts: Record<FeedbackStatus, number> = { new: 0, done: 0 };
  for (const r of rows) counts[r.status]++;
  return counts;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** True when the bytes start like a PNG. Anything else is not served, whatever its name. */
export function isPng(bytes: Uint8Array): boolean {
  return bytes.length > PNG_SIGNATURE.length && PNG_SIGNATURE.every((b, i) => bytes[i] === b);
}

/**
 * Live feedback and Demo Conference feedback on one list (T522), newest first.
 * Demo rows are marked `demo` and counted in the tabs like any other; `status`
 * filters both. With no demo rows this is exactly the live result.
 */
export function mergeDemoFeedback(
  live: { rows: FeedbackRow[]; counts: Record<FeedbackStatus, number> },
  demoAll: readonly FeedbackRow[],
  status: FeedbackStatus | undefined,
): { rows: FeedbackRow[]; counts: Record<FeedbackStatus, number> } {
  if (demoAll.length === 0) return live;
  const demo = demoAll.map((r) => ({ ...r, demo: true as const, hasImage: false }));
  const demoCounts = countByStatus(demo);
  const shown = status ? demo.filter((r) => r.status === status) : demo;
  return {
    rows: [...live.rows, ...shown].sort((a, b) => b.createdAtMs - a.createdAtMs),
    counts: { new: live.counts.new + demoCounts.new, done: live.counts.done + demoCounts.done },
  };
}
