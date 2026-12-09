/**
 * `settings/appContent`: which sections of the attendee app show the bundled
 * sample content and which show real data (T503).
 *
 * The 2027 programme is not published yet, so a phone opened today would show
 * one stray real session as the whole agenda, and an empty Community tab. The
 * app ships a sample programme, sample people and a sample board for exactly
 * this. This document lets an organizer switch each section to real data from
 * the dashboard the day it is ready, with no app release.
 *
 * Three modes per section:
 *
 * - `sample` shows only the bundled sample, whatever Firestore holds. The
 *   exception is `community`: attendees post there, so real posts always show,
 *   above the read-only sample topics (T503b).
 * - `auto` shows real data once there is any. For most sections that means the
 *   sample stands in only while the collection is empty; for `community` the
 *   real posts sit above the sample ones.
 * - `real` never shows a sample.
 *
 * Stored the way every other settings bag is (`saveSettings` in the dashboard):
 * `{ eventId, key, values: { sources: { sessions: 'sample', ... } } }`. The app
 * reads it signed out (it is in `PUBLIC_SETTINGS_KEYS`), and a missing,
 * unreadable or malformed document resolves to `APP_CONTENT_DEFAULTS`, one
 * section at a time, so one bad value cannot switch the others.
 */

import { EVENT_ID } from "./event.js";

export const APP_CONTENT_SECTIONS = [
  "sessions",
  "tracks",
  "speakers",
  "sponsors",
  "exhibitors",
  "directory",
  "community",
  "venue",
] as const;

export type AppContentSection = (typeof APP_CONTENT_SECTIONS)[number];

export const APP_CONTENT_MODES = ["sample", "auto", "real"] as const;

export type AppContentMode = (typeof APP_CONTENT_MODES)[number];

export type AppContentSources = Record<AppContentSection, AppContentMode>;

/**
 * What the app does with no document, and per section with a bad value.
 *
 * The programme sections default to `sample` because one real session must
 * not replace the whole sample programme. `directory` defaults to `sample` too
 * (owner, 2026-12-05: "for the people tab have fake people with pfp and
 * images"), so the People tab shows the sample people with their stock photos
 * until the organizer switches it. `venue` stays `auto`, as it was.
 */
export const APP_CONTENT_DEFAULTS: AppContentSources = {
  sessions: "sample",
  tracks: "sample",
  speakers: "sample",
  sponsors: "sample",
  exhibitors: "sample",
  directory: "sample",
  community: "sample",
  venue: "auto",
};

/** Printed names, for the dashboard card. */
export const APP_CONTENT_SECTION_LABELS: Record<AppContentSection, string> = {
  sessions: "Agenda sessions",
  tracks: "Tracks",
  speakers: "Speakers",
  sponsors: "Sponsors",
  exhibitors: "Exhibitors",
  directory: "Attendee directory",
  community: "Community posts",
  venue: "Venue map",
};

export const APP_CONTENT_MODE_LABELS: Record<AppContentMode, string> = {
  sample: "Sample",
  auto: "Auto",
  real: "Real",
};

export function isAppContentMode(v: unknown): v is AppContentMode {
  return typeof v === "string" && (APP_CONTENT_MODES as readonly string[]).includes(v);
}

/**
 * A `sources` map, checked one section at a time.
 *
 * Unknown sections are dropped and bad values fall back to the default for
 * that section only.
 */
export function resolveAppContentSources(sources: unknown): AppContentSources {
  const out: AppContentSources = { ...APP_CONTENT_DEFAULTS };
  if (!sources || typeof sources !== "object" || Array.isArray(sources)) return out;
  const raw = sources as Record<string, unknown>;
  for (const section of APP_CONTENT_SECTIONS) {
    const v = raw[section];
    if (isAppContentMode(v)) out[section] = v;
  }
  return out;
}

/**
 * The whole `settings/appContent` document, as the app receives it.
 *
 * A document for another event is ignored, like every settings bag. A bare
 * `{ sources }` (no `values` wrapper) is accepted too, so a hand-edited
 * document in the console still works.
 */
export function appContentFromDoc(doc: unknown): AppContentSources {
  if (!doc || typeof doc !== "object") return { ...APP_CONTENT_DEFAULTS };
  const d = doc as { eventId?: unknown; values?: { sources?: unknown }; sources?: unknown };
  if (d.eventId !== undefined && d.eventId !== EVENT_ID) return { ...APP_CONTENT_DEFAULTS };
  const values = d.values && typeof d.values === "object" ? d.values : undefined;
  return resolveAppContentSources(values?.sources ?? d.sources);
}
