/**
 * The in-app banner (T523): which announcements slide in at the top of the
 * screen while the app is open, and in what order. Pure, so the rules are
 * pinned by `banner-core.test.ts` without a renderer or storage.
 *
 * No push reaches a phone today (the app never registers for it), so this is
 * the main way an announcement or a sponsor message gets noticed. It has to
 * catch what arrived while the app was closed, once, on the next open or
 * return to the foreground.
 *
 * ── The mark ────────────────────────────────────────────────────────────────
 *
 * One number per account on this phone: the `createdAt` (server time, ms) of
 * the newest announcement a banner has been shown for. Everything newer is
 * waiting; everything at or below it never shows again.
 *
 * The mark moves when a banner is shown, not when it is queued, so a crash or
 * a kill halfway through the queue loses nothing: the rest are still newer
 * than the mark on the next open. Banners go oldest first, so each one shown
 * also covers anything older that was folded into "+N more".
 *
 * ── The first run on a phone ────────────────────────────────────────────────
 *
 * With no mark yet, only the last 24 hours count (newest three at most), not
 * the whole backlog. When there is nothing that recent the mark is set to the
 * newest announcement straight away, so the backlog never comes back.
 *
 * Separate from `announcements-seen.ts`, which is "has the list been opened":
 * a banner that slid past is not the same as having read the list, so the
 * "N new" on Community stays until the list is opened.
 */

/** One announcement as the banner needs it. */
export interface BannerItem {
  id: string;
  title: string;
  body: string;
  /** Server time in ms; null while a write is still pending. */
  createdAtMs: number | null;
  /** A sponsor message: an announcement posted on a sponsor's behalf. */
  sponsorId?: string;
  /**
   * Set on the last banner of a batch that had more waiting than it shows:
   * how many older ones were folded in. It says "+N more in Announcements"
   * and opens the list.
   */
  more?: number;
}

/** How long a banner stays before it slides away by itself. */
export const BANNER_SHOW_MS = 5000;

/** At most this many banners from one batch; the rest are "+N more". */
export const BANNER_QUEUE_MAX = 3;

/** On a phone's first run, how far back counts as news. */
export const BANNER_FIRST_RUN_MS = 24 * 60 * 60 * 1000;

export interface BannerPlan {
  /** To add to the queue, oldest first. */
  enqueue: BannerItem[];
  /**
   * A mark to store now, or null to leave it. Only set on a first run with
   * nothing recent to show, so the backlog is handled without a banner.
   */
  mark: number | null;
}

type Timed = BannerItem & { createdAtMs: number };

function timedOnly(items: readonly BannerItem[]): Timed[] {
  return items.filter(
    (i): i is Timed => typeof i.createdAtMs === 'number' && Number.isFinite(i.createdAtMs),
  );
}

/**
 * Decide what a delivery of the announcement list adds to the queue. Run on
 * every delivery and on every return to the foreground.
 *
 * `mark` is the stored mark, or null on this account's first run on this
 * phone. `skip` holds ids already queued or on screen.
 */
export function planBanners(input: {
  items: readonly BannerItem[];
  mark: number | null;
  nowMs: number;
  skip?: ReadonlySet<string>;
}): BannerPlan {
  const timed = timedOnly(input.items);
  const firstRun = input.mark === null;
  const waiting = timed
    .filter((i) =>
      firstRun ? input.nowMs - i.createdAtMs <= BANNER_FIRST_RUN_MS : i.createdAtMs > input.mark!,
    )
    .filter((i) => !input.skip?.has(i.id))
    .sort((a, b) => a.createdAtMs - b.createdAtMs);

  if (firstRun && waiting.length === 0 && !(input.skip?.size)) {
    return { enqueue: [], mark: timed.reduce((m, i) => Math.max(m, i.createdAtMs), 0) };
  }

  const shown = waiting.slice(-BANNER_QUEUE_MAX);
  const folded = waiting.length - shown.length;
  if (folded > 0) shown[shown.length - 1] = { ...shown[shown.length - 1], more: folded };
  return { enqueue: shown, mark: null };
}

/** The mark once `item` has been shown. Never moves backwards. */
export function markAfterShow(mark: number | null, item: BannerItem): number | null {
  if (typeof item.createdAtMs !== 'number') return mark;
  return Math.max(mark ?? 0, item.createdAtMs);
}

/** "+2 more in Announcements". */
export function moreLabel(more: number | undefined): string {
  return more && more > 0 ? `+${more} more in Announcements` : '';
}

/** Append, keeping one entry per id. */
export function enqueueBanners(queue: readonly BannerItem[], add: readonly BannerItem[]): BannerItem[] {
  const ids = new Set(queue.map((i) => i.id));
  const out = [...queue];
  for (const item of add) {
    if (ids.has(item.id)) continue;
    ids.add(item.id);
    out.push(item);
  }
  return out;
}

/** Where tapping a banner goes. */
export type BannerTarget =
  | { kind: 'sponsor'; id: string }
  | { kind: 'announcements' };

/**
 * A sponsor message opens the sponsor, when the sponsor is listed; anything
 * else (a message from a sponsor since hidden, or a banner standing for
 * several) opens Announcements.
 */
export function bannerTarget(item: BannerItem, sponsorListed: (id: string) => boolean): BannerTarget {
  // "+N more" is about the list, so it opens the list.
  if (item.more) return { kind: 'announcements' };
  return item.sponsorId && sponsorListed(item.sponsorId)
    ? { kind: 'sponsor', id: item.sponsorId }
    : { kind: 'announcements' };
}

/**
 * The stored mark from AsyncStorage's string. Anything unreadable counts as
 * "no mark", which only costs one silent first delivery.
 */
export function parseMark(raw: string | null): number | null {
  if (raw == null) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * The one banner `EXPO_PUBLIC_BANNER_PREVIEW` puts up, for screenshots. Not an
 * announcement: it is never written anywhere and, with no `createdAtMs`,
 * never moves the mark.
 * `sponsor` (or `1`) shows a sample sponsor message, `announcement` an
 * ordinary one; anything else shows nothing.
 */
export function previewBanner(flag: string | undefined): BannerItem | null {
  const v = (flag ?? '').trim().toLowerCase();
  if (v === 'announcement') {
    return {
      id: 'demo-banner-announcement',
      title: 'Room change',
      body: 'The GraphRAG talk at 10:00 has moved to the Library.',
      createdAtMs: null,
    };
  }
  if (v === '1' || v === 'sponsor') {
    return {
      id: 'demo-banner-sponsor',
      title: 'Live GraphRAG demo at 11:00',
      body: 'Come to booth 1 for a live demo and a free trial code.',
      createdAtMs: null,
      sponsorId: 'demo-spn-quillmesh',
    };
  }
  return null;
}
