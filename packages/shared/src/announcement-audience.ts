import type { AnnouncementAudience, AnnouncementEmailMode } from "./models.js";

/**
 * Targeted, scheduled announcements (T569): the decisions that need no
 * Firestore handle. The dashboard resolves an audience against its attendee
 * list (`apps/organizer/src/lib/announcement-delivery.ts`); this holds what
 * the form, the timer and the tests have to agree on.
 */

/** The notice id a targeted announcement is written under, per person. */
export function announcementNoticeId(queueId: string): string {
  return `ann_${queueId}`;
}

/** Where a tap on a targeted announcement goes in the app. */
export const ANNOUNCEMENTS_HREF = "/community/announcements";

/** At least this far ahead, so "schedule" is never a slow way of saying "now". */
export const SCHEDULE_MIN_LEAD_MS = 2 * 60_000;
/** At most this far ahead. Anything later is almost certainly a typo in the year. */
export const SCHEDULE_MAX_LEAD_MS = 120 * 24 * 60 * 60_000;

/** A send that took its claim this long ago and never finished was interrupted. */
export const ANNOUNCEMENT_CLAIM_STALE_MS = 5 * 60_000;
/** Interrupted sends are retried this many times in all, then marked failed. */
export const ANNOUNCEMENT_MAX_ATTEMPTS = 3;

export const EMAIL_MODE_LABELS: Record<AnnouncementEmailMode, string> = {
  none: "Do not email",
  all: "Email everyone in the audience",
  "no-app": "Email only people who have not opened the app",
};

export function isEmailMode(v: unknown): v is AnnouncementEmailMode {
  return v === "none" || v === "all" || v === "no-app";
}

/**
 * The form's audience fields, checked. `kind` is `everyone`, `tickets`,
 * `categories` or `segment`; the lists come from checkboxes.
 */
export function parseAnnouncementAudience(input: {
  kind: string;
  ticketTypes?: readonly string[];
  categoryIds?: readonly string[];
  segment?: string;
}): AnnouncementAudience | { error: string } {
  const clean = (xs: readonly string[] | undefined) =>
    [...new Set((xs ?? []).map((x) => x.trim()).filter(Boolean))].sort();
  switch (input.kind) {
    case "everyone":
      return { kind: "everyone" };
    case "tickets": {
      const ticketTypes = clean(input.ticketTypes);
      if (!ticketTypes.length) return { error: "Tick at least one ticket type." };
      return { kind: "tickets", ticketTypes };
    }
    case "categories": {
      const categoryIds = clean(input.categoryIds);
      if (!categoryIds.length) return { error: "Tick at least one category." };
      return { kind: "categories", categoryIds };
    }
    case "segment": {
      const segment = (input.segment ?? "").trim();
      if (!/^[a-z]+:[^\s].*$/.test(segment)) return { error: "Choose a segment." };
      return { kind: "segment", segment };
    }
    default:
      return { error: "Choose who receives this." };
  }
}

/** Why a chosen send time cannot be used, or null. */
export function scheduleProblem(sendAtMs: number, nowMs: number): string | null {
  if (!Number.isFinite(sendAtMs)) return "Enter a date and time to send it.";
  if (sendAtMs - nowMs < SCHEDULE_MIN_LEAD_MS) {
    return "Pick a time at least two minutes from now, or send it now.";
  }
  if (sendAtMs - nowMs > SCHEDULE_MAX_LEAD_MS) return "Pick a time within the next four months.";
  return null;
}

/**
 * What the timer should do with one queue entry right now.
 *
 * - `send`: scheduled and due.
 * - `retry`: a send that claimed it and went quiet (a restart mid-send). Every
 *   delivery step is recorded as it finishes, so a retry repeats none of them.
 * - `fail`: interrupted too many times; stop and say so on the dashboard.
 */
export function queueAction(
  entry: {
    status: string;
    sendAtMs?: number | null;
    claimedAtMs?: number | null;
    attempts?: number | null;
  },
  nowMs: number,
): "send" | "retry" | "fail" | null {
  if (entry.status === "scheduled") {
    return entry.sendAtMs != null && entry.sendAtMs <= nowMs ? "send" : null;
  }
  if (entry.status === "sending") {
    const claimed = entry.claimedAtMs ?? 0;
    if (nowMs - claimed < ANNOUNCEMENT_CLAIM_STALE_MS) return null;
    return (entry.attempts ?? 0) >= ANNOUNCEMENT_MAX_ATTEMPTS ? "fail" : "retry";
  }
  return null;
}

/**
 * Who gets an email, from one resolved person.
 *
 * `no-app` is Whova's "attendees without the app will only get an email":
 * someone who has signed in reads it in the app; someone who has not would
 * otherwise never see it.
 */
export function wantsEmail(mode: AnnouncementEmailMode, person: { signedIn: boolean; email?: string }): boolean {
  if (!person.email) return false;
  if (mode === "all") return true;
  if (mode === "no-app") return !person.signedIn;
  return false;
}
