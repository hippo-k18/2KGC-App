/**
 * Sponsor banners, the counts behind them, and the sponsor ROI report (T566, B4).
 *
 * ── The pieces ──────────────────────────────────────────────────────────────
 *
 * `sponsorBanners/{id}`  Artwork, placements, weight and dates. Written by the
 *                        dashboard (Admin SDK); read by registered attendees,
 *                        because the app renders them.
 * `sponsorEvents/{day}_{who}`  One document per person per event day (`who`
 *                        is the uid, or `web` for the website). A map of
 *                        counts keyed by `eventKey`. Written only by the
 *                        website's `/api/app/sponsor-events` route, which caps
 *                        each key per person per day, so one phone cannot
 *                        turn into a thousand impressions.
 * `sponsorStats/{sponsorId}`  The roll-up the report reads, written by the
 *                        dashboard's `/api/cron/sponsor-stats` (a droplet
 *                        timer) and its "Refresh now" button. Server-only.
 *
 * Pure on purpose: the app, the website and the dashboard each import these,
 * and the arithmetic is tested without Firestore.
 */

import { TIME_ZONE } from "./event.js";

// ---------------------------------------------------------------------------
// Placements
// ---------------------------------------------------------------------------

/**
 * Where a banner can appear. Whova sells banners by placement, so the report
 * counts by placement too. `leaderboard` is the leaderboard sponsorship: one
 * sponsor at a time (see `leaderboardClash`). `registration` is the website's
 * order confirmation, the page a buyer lands on after paying.
 */
export const BANNER_PLACEMENTS = [
  "home",
  "agenda",
  "community",
  "announcements",
  "leaderboard",
  "registration",
] as const;
export type BannerPlacement = (typeof BANNER_PLACEMENTS)[number];

export const BANNER_PLACEMENT_LABEL: Record<BannerPlacement, string> = {
  home: "Home, top",
  agenda: "Agenda list",
  community: "Community feed",
  announcements: "Announcements",
  leaderboard: "Leaderboard sponsorship",
  registration: "After registration (website)",
};

export function isBannerPlacement(v: unknown): v is BannerPlacement {
  return typeof v === "string" && (BANNER_PLACEMENTS as readonly string[]).includes(v);
}

/**
 * Counted places that are not banners: the sponsor's own page in the app, and
 * a document opened from it.
 */
export const SPONSOR_SURFACES = ["profile"] as const;
export type SponsorSurface = BannerPlacement | (typeof SPONSOR_SURFACES)[number];

export function isSponsorSurface(v: unknown): v is SponsorSurface {
  return isBannerPlacement(v) || v === "profile";
}

/** Recommended artwork. Whova's rotating banner is a wide strip; 4:1 reads on a phone and on the web. */
export const BANNER_ASPECT = 4;
export const BANNER_RECOMMENDED = { width: 1200, height: 300 } as const;
/** How long one banner stays before the next in the rotation. */
export const BANNER_ROTATE_MS = 8000;
export const BANNER_ALT_MAX = 120;

// ---------------------------------------------------------------------------
// Banner documents
// ---------------------------------------------------------------------------

/** `sponsorBanners/{id}`. Dates are event-local days (`YYYY-MM-DD`), inclusive. */
export interface SponsorBannerDoc {
  eventId: string;
  sponsorId: string;
  /** Download-token URL of the artwork in Storage, `sponsors/{sponsorId}/banner-{id}.{ext}`. */
  imageURL: string;
  /** What a screen reader says. Defaults to the sponsor's name. */
  alt?: string;
  /** `sponsor` opens the sponsor's page in the app; `url` opens `url`. */
  link: "sponsor" | "url";
  url?: string;
  placements: BannerPlacement[];
  /** 1 to 5. Absent means "by tier": the tier's size on Sponsor Tiering. */
  weight?: number;
  startsOn?: string;
  endsOn?: string;
  /** Paused banners are kept, with their counts, but never shown. */
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

/** A banner as the screens use it: the doc plus its id. */
export interface BannerRow extends SponsorBannerDoc {
  id: string;
}

export const BANNER_WEIGHT_MIN = 1;
export const BANNER_WEIGHT_MAX = 5;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A day string, or undefined for anything that is not one. */
export function cleanDay(v: unknown): string | undefined {
  return typeof v === "string" && DAY.test(v) ? v : undefined;
}

/** Read a stored banner defensively. Null when it cannot be shown at all. */
export function bannerFromDoc(id: string, d: Record<string, unknown> | undefined): BannerRow | null {
  if (!d) return null;
  const imageURL = typeof d.imageURL === "string" ? d.imageURL : "";
  const sponsorId = typeof d.sponsorId === "string" ? d.sponsorId : "";
  if (!imageURL || !sponsorId) return null;
  const placements = Array.isArray(d.placements) ? d.placements.filter(isBannerPlacement) : [];
  const weight = typeof d.weight === "number" && Number.isFinite(d.weight) ? clampWeight(d.weight) : undefined;
  const url = typeof d.url === "string" && /^https:\/\//i.test(d.url) ? d.url : undefined;
  return {
    id,
    eventId: typeof d.eventId === "string" ? d.eventId : "",
    sponsorId,
    imageURL,
    alt: typeof d.alt === "string" && d.alt.trim() ? d.alt.trim().slice(0, BANNER_ALT_MAX) : undefined,
    link: d.link === "url" && url ? "url" : "sponsor",
    url,
    placements: [...new Set(placements)],
    weight,
    startsOn: cleanDay(d.startsOn),
    endsOn: cleanDay(d.endsOn),
    active: d.active === true,
  };
}

export function clampWeight(n: number): number {
  return Math.min(BANNER_WEIGHT_MAX, Math.max(BANNER_WEIGHT_MIN, Math.round(n)));
}

/** Today's date where the conference is, as `YYYY-MM-DD`. */
export function eventDay(at: Date, timeZone: string = TIME_ZONE): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Active, and today is inside its dates. */
export function bannerIsLive(b: Pick<BannerRow, "active" | "startsOn" | "endsOn">, day: string): boolean {
  if (!b.active) return false;
  if (b.startsOn && day < b.startsOn) return false;
  if (b.endsOn && day > b.endsOn) return false;
  return true;
}

/**
 * The banners to rotate in one placement today, skipping any whose sponsor is
 * no longer listed (hidden or archived), so a dropped sponsor cannot linger
 * in the app.
 */
export function bannersFor(
  banners: readonly BannerRow[],
  placement: BannerPlacement,
  day: string,
  listedSponsorIds?: ReadonlySet<string>,
): BannerRow[] {
  return banners.filter(
    (b) =>
      b.placements.includes(placement) &&
      bannerIsLive(b, day) &&
      (!listedSponsorIds || listedSponsorIds.has(b.sponsorId)),
  );
}

/**
 * A banner's weight: its own, or its sponsor's tier size (Platinum 3, Gold 2,
 * Silver and Bronze 1 by default), or 1.
 */
export function bannerWeight(
  b: Pick<BannerRow, "weight" | "sponsorId">,
  tierOf: (sponsorId: string) => string | undefined,
  tiers: readonly { id: string; size: number }[],
): number {
  if (b.weight != null) return clampWeight(b.weight);
  const tier = tierOf(b.sponsorId);
  const size = tiers.find((t) => t.id === tier)?.size;
  return typeof size === "number" && size > 0 ? clampWeight(size) : 1;
}

/**
 * One full cycle of the rotation: each banner appears `weight` times, spread
 * out rather than bunched (smooth weighted round robin, the order nginx uses),
 * so a weight-3 banner is shown three times as often without three in a row.
 * Ties break by id so every phone computes the same cycle.
 */
export function rotationCycle<T extends { id: string }>(items: readonly { item: T; weight: number }[]): T[] {
  const list = [...items]
    .filter((x) => x.weight > 0)
    .sort((a, b) => (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0));
  const total = list.reduce((n, x) => n + x.weight, 0);
  const current = list.map(() => 0);
  const out: T[] = [];
  for (let step = 0; step < total; step++) {
    let best = 0;
    for (let i = 0; i < list.length; i++) {
      current[i] += list[i].weight;
      if (current[i] > current[best]) best = i;
    }
    current[best] -= total;
    out.push(list[best].item);
  }
  return out;
}

/** Each banner's share of the rotation, 0 to 1, for the dashboard. */
export function rotationShares(weights: readonly { id: string; weight: number }[]): Map<string, number> {
  const total = weights.reduce((n, w) => n + Math.max(0, w.weight), 0);
  return new Map(weights.map((w) => [w.id, total > 0 ? Math.max(0, w.weight) / total : 0]));
}

/**
 * The leaderboard is sold to one sponsor at a time, as Whova sells it. Two
 * live leaderboard banners from different sponsors whose dates overlap clash;
 * the dashboard refuses the second.
 */
export function leaderboardClash(
  banners: readonly BannerRow[],
  candidate: Pick<BannerRow, "id" | "sponsorId" | "placements" | "active" | "startsOn" | "endsOn">,
): BannerRow | null {
  if (!candidate.active || !candidate.placements.includes("leaderboard")) return null;
  const lo = (b: { startsOn?: string }) => b.startsOn ?? "0000-00-00";
  const hi = (b: { endsOn?: string }) => b.endsOn ?? "9999-99-99";
  return (
    banners.find(
      (b) =>
        b.id !== candidate.id &&
        b.sponsorId !== candidate.sponsorId &&
        b.active &&
        b.placements.includes("leaderboard") &&
        lo(b) <= hi(candidate) &&
        lo(candidate) <= hi(b),
    ) ?? null
  );
}

// ---------------------------------------------------------------------------
// Events from the app
// ---------------------------------------------------------------------------

/** What is counted. `document` is a document opened from a sponsor's page. */
export const SPONSOR_EVENT_KINDS = ["impression", "tap", "profile", "document"] as const;
export type SponsorEventKind = (typeof SPONSOR_EVENT_KINDS)[number];

/** One line of a batch from the app. */
export interface SponsorEventInput {
  sponsorId: string;
  placement: SponsorSurface;
  kind: SponsorEventKind;
  bannerId?: string;
  count: number;
}

/**
 * Per person, per key, per event day. Generous for a real person (a banner
 * re-shown every 8 seconds for a while) and small enough that a scripted
 * phone cannot carry a sponsor's report.
 */
export const SPONSOR_EVENT_CAPS: Record<SponsorEventKind, number> = {
  impression: 60,
  tap: 20,
  profile: 20,
  document: 30,
};

/** Lines per request. The app flushes about every 30 seconds. */
export const SPONSOR_EVENT_BATCH_MAX = 50;

const ID = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * A batch from the app, cleaned: unknown kinds, places and ids dropped, the
 * same key folded together, counts made whole numbers from 1 to the cap.
 * Impressions and taps need a banner; profile views and documents are on the
 * profile and have none.
 */
export function normaliseEventBatch(raw: unknown): SponsorEventInput[] {
  if (!Array.isArray(raw)) return [];
  const merged = new Map<string, SponsorEventInput>();
  for (const r of raw.slice(0, SPONSOR_EVENT_BATCH_MAX)) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const kind = o.kind;
    if (typeof kind !== "string" || !(SPONSOR_EVENT_KINDS as readonly string[]).includes(kind)) continue;
    const k = kind as SponsorEventKind;
    if (typeof o.sponsorId !== "string" || !ID.test(o.sponsorId)) continue;
    if (!isSponsorSurface(o.placement)) continue;
    const isBannerKind = k === "impression" || k === "tap";
    if (isBannerKind !== (o.placement !== "profile")) continue;
    let bannerId: string | undefined;
    if (isBannerKind) {
      if (typeof o.bannerId !== "string" || !ID.test(o.bannerId)) continue;
      bannerId = o.bannerId;
    }
    const n = typeof o.count === "number" && Number.isFinite(o.count) ? Math.floor(o.count) : 1;
    if (n < 1) continue;
    const line: SponsorEventInput = { sponsorId: o.sponsorId, placement: o.placement, kind: k, count: n, ...(bannerId ? { bannerId } : {}) };
    const key = eventKey(line);
    const prev = merged.get(key);
    const count = Math.min(SPONSOR_EVENT_CAPS[k], (prev?.count ?? 0) + n);
    merged.set(key, { ...line, count });
  }
  return [...merged.values()];
}

/**
 * The map key in `sponsorEvents`: `sponsor|place|kind|banner`. Ids never
 * contain `|`, and unlike `~` it is legal in a Firestore field path.
 */
export function eventKey(e: Pick<SponsorEventInput, "sponsorId" | "placement" | "kind" | "bannerId">): string {
  return `${e.sponsorId}|${e.placement}|${e.kind}|${e.bannerId ?? "-"}`;
}

export function parseEventKey(key: string): Omit<SponsorEventInput, "count"> | null {
  const [sponsorId, placement, kind, banner] = key.split("|");
  if (!sponsorId || !isSponsorSurface(placement)) return null;
  if (!(SPONSOR_EVENT_KINDS as readonly string[]).includes(kind)) return null;
  return {
    sponsorId,
    placement,
    kind: kind as SponsorEventKind,
    ...(banner && banner !== "-" ? { bannerId: banner } : {}),
  };
}

/** `sponsorEvents/{day}_{who}`. `who` is a uid, or `web`. */
export interface SponsorEventsDoc {
  day: string;
  /** The uid, or `web` for the website's order page (no person, no cap). */
  who: string;
  counts: Record<string, number>;
  updatedAt?: unknown;
}

export const WEB_EVENTS_WHO = "web";

export function sponsorEventsDocId(day: string, who: string): string {
  return `${day}_${who}`;
}

/**
 * Add a batch to one person's day, never past the cap. Returns the new counts
 * and how much was actually added, so the route can say so.
 */
export function addToDay(
  counts: Readonly<Record<string, number>>,
  batch: readonly SponsorEventInput[],
  capped = true,
): { counts: Record<string, number>; added: number } {
  const next: Record<string, number> = { ...counts };
  let added = 0;
  for (const e of batch) {
    const key = eventKey(e);
    const have = typeof next[key] === "number" ? next[key] : 0;
    const room = capped ? Math.max(0, SPONSOR_EVENT_CAPS[e.kind] - have) : e.count;
    const take = Math.min(room, e.count);
    if (take <= 0) continue;
    next[key] = have + take;
    added += take;
  }
  return { counts: next, added };
}

// ---------------------------------------------------------------------------
// Roll-up
// ---------------------------------------------------------------------------

/** One placement on one day. `viewers` is people, not views; the web has none. */
export interface PlacementDay {
  impressions: number;
  taps: number;
  viewers: number;
}

/** One sponsor on one day. */
export interface SponsorDay {
  placements: Partial<Record<BannerPlacement, PlacementDay>>;
  profileViews: number;
  profileViewers: number;
  documentOpens: number;
  /** Per banner, for the dashboard's banner list. */
  banners: Record<string, { impressions: number; taps: number }>;
}

export function emptySponsorDay(): SponsorDay {
  return { placements: {}, profileViews: 0, profileViewers: 0, documentOpens: 0, banners: {} };
}

/**
 * Every sponsor's numbers for one day, from that day's `sponsorEvents`
 * documents. Each document is one person (or the web), so counting the
 * documents a key appears in gives people reached.
 */
export function rollupDay(docs: readonly Pick<SponsorEventsDoc, "who" | "counts">[]): Map<string, SponsorDay> {
  const out = new Map<string, SponsorDay>();
  const day = (id: string) => {
    let d = out.get(id);
    if (!d) out.set(id, (d = emptySponsorDay()));
    return d;
  };
  for (const doc of docs) {
    const person = doc.who !== WEB_EVENTS_WHO;
    const seenPlace = new Set<string>();
    const seenProfile = new Set<string>();
    for (const [key, raw] of Object.entries(doc.counts ?? {})) {
      const n = typeof raw === "number" && raw > 0 ? Math.floor(raw) : 0;
      if (!n) continue;
      const e = parseEventKey(key);
      if (!e) continue;
      const d = day(e.sponsorId);
      if (e.kind === "profile") {
        d.profileViews += n;
        if (person && !seenProfile.has(e.sponsorId)) {
          seenProfile.add(e.sponsorId);
          d.profileViewers += 1;
        }
        continue;
      }
      if (e.kind === "document") {
        d.documentOpens += n;
        continue;
      }
      if (!isBannerPlacement(e.placement)) continue;
      const p = (d.placements[e.placement] ??= { impressions: 0, taps: 0, viewers: 0 });
      const b = e.bannerId ? (d.banners[e.bannerId] ??= { impressions: 0, taps: 0 }) : null;
      if (e.kind === "impression") {
        p.impressions += n;
        if (b) b.impressions += n;
        const seenKey = `${e.sponsorId}|${e.placement}`;
        if (person && !seenPlace.has(seenKey)) {
          seenPlace.add(seenKey);
          p.viewers += 1;
        }
      } else {
        p.taps += n;
        if (b) b.taps += n;
      }
    }
  }
  return out;
}

/** `sponsorStats/{sponsorId}`. Server-only. */
export interface SponsorStatsDoc {
  sponsorId: string;
  days: Record<string, SponsorDay>;
  /** Distinct attendees who scanned the booth code (B5). Device-only stamps do not count. */
  boothVisits: number;
  boothVisitsByDay: Record<string, number>;
  leads: { total: number; hot: number; warm: number; cold: number };
  links: { clicks: number; orders: number; count: number };
  /** ISO time of the roll-up that wrote this. */
  rolledUpAt: string;
}

export interface SponsorRoiTotals {
  impressions: number;
  taps: number;
  /** Taps over impressions, 0 to 1. */
  tapRate: number;
  /** Summed daily reach: a person seen on two days counts twice. */
  dailyViewers: number;
  profileViews: number;
  profileViewers: number;
  documentOpens: number;
  boothVisits: number;
  leads: SponsorStatsDoc["leads"];
  links: SponsorStatsDoc["links"];
  byPlacement: { placement: BannerPlacement; impressions: number; taps: number; viewers: number }[];
  byDay: { day: string; impressions: number; taps: number; profileViews: number; boothVisits: number }[];
  banners: Record<string, { impressions: number; taps: number }>;
}

/** The numbers the report prints, summed from the stored days. */
export function roiTotals(stats: Partial<SponsorStatsDoc> | null | undefined): SponsorRoiTotals {
  const days = stats?.days ?? {};
  const place = new Map<BannerPlacement, { impressions: number; taps: number; viewers: number }>();
  const banners: Record<string, { impressions: number; taps: number }> = {};
  let impressions = 0;
  let taps = 0;
  let dailyViewers = 0;
  let profileViews = 0;
  let profileViewers = 0;
  let documentOpens = 0;
  const visitsByDay = stats?.boothVisitsByDay ?? {};
  const dayKeys = new Set([...Object.keys(days), ...Object.keys(visitsByDay)]);
  const byDay: SponsorRoiTotals["byDay"] = [];
  for (const day of [...dayKeys].sort()) {
    const d = days[day];
    let di = 0;
    let dt = 0;
    if (d) {
      for (const p of BANNER_PLACEMENTS) {
        const v = d.placements?.[p];
        if (!v) continue;
        const acc = place.get(p) ?? { impressions: 0, taps: 0, viewers: 0 };
        acc.impressions += v.impressions || 0;
        acc.taps += v.taps || 0;
        acc.viewers += v.viewers || 0;
        place.set(p, acc);
        di += v.impressions || 0;
        dt += v.taps || 0;
        dailyViewers += v.viewers || 0;
      }
      profileViews += d.profileViews || 0;
      profileViewers += d.profileViewers || 0;
      documentOpens += d.documentOpens || 0;
      for (const [id, b] of Object.entries(d.banners ?? {})) {
        const acc = (banners[id] ??= { impressions: 0, taps: 0 });
        acc.impressions += b.impressions || 0;
        acc.taps += b.taps || 0;
      }
    }
    impressions += di;
    taps += dt;
    byDay.push({
      day,
      impressions: di,
      taps: dt,
      profileViews: d?.profileViews || 0,
      boothVisits: visitsByDay[day] || 0,
    });
  }
  return {
    impressions,
    taps,
    tapRate: impressions > 0 ? taps / impressions : 0,
    dailyViewers,
    profileViews,
    profileViewers,
    documentOpens,
    boothVisits: stats?.boothVisits ?? 0,
    leads: stats?.leads ?? { total: 0, hot: 0, warm: 0, cold: 0 },
    links: stats?.links ?? { clicks: 0, orders: 0, count: 0 },
    byPlacement: BANNER_PLACEMENTS.filter((p) => place.has(p)).map((p) => ({ placement: p, ...place.get(p)! })),
    byDay,
    banners,
  };
}

/** "3.2%". Nothing to divide by reads as a dash, not 0%. */
export function percent(rate: number, impressions: number): string {
  if (impressions <= 0) return "–";
  return `${(rate * 100).toFixed(rate >= 0.1 ? 0 : 1)}%`;
}

// ---------------------------------------------------------------------------
// The shareable report link
// ---------------------------------------------------------------------------

/**
 * `sponsorReportLinks/{token}` → the sponsor it shows. Server-only. The token
 * is the capability: anyone holding the link sees that one sponsor's report,
 * and nothing else. Revoking deletes the document.
 */
export interface SponsorReportLinkDoc {
  sponsorId: string;
  createdAt: unknown;
  createdBy?: string;
}

export const REPORT_TOKEN = /^[A-Za-z0-9_-]{32,64}$/;
export const SPONSOR_REPORT_PATH = "/sponsor-report";
