/**
 * The in-app banner (T523, reworked in T539): which announcements slide in at
 * the top of the screen while the app is open. Pure, so the rules are pinned
 * by `banner-core.test.ts` without a renderer or storage.
 *
 * No push reaches a phone today (the app never registers for it), so this is
 * the main way an announcement or a sponsor message gets noticed. It catches
 * what arrived while the app was closed, once, on the next open or return to
 * the foreground.
 *
 * ── The mark ────────────────────────────────────────────────────────────────
 *
 * One number per account and conference on this phone: the `createdAt`
 * (server time, ms) of the newest announcement a banner has covered.
 * Everything newer is waiting; everything at or below it never shows again.
 *
 * ── Calm by design (T539) ───────────────────────────────────────────────────
 *
 * The owner on build 8: "when I first join the conference I am bombarded with
 * notifications". Two causes. The first run counted the last 24 hours, up to
 * three banners in a row; and the announcement list is empty for a moment
 * before its first delivery, which planned a first run against nothing, set
 * the mark to 0 and then treated the whole list as news. Now:
 *
 * - nothing is planned until the list has been delivered once;
 * - first entry to a conference marks everything already there as seen and
 *   shows nothing (the list itself still says what is new);
 * - a catch-up is ONE banner, the newest, with "+N more" for the rest;
 * - at most one banner per `BANNER_MIN_GAP_MS`: whatever arrives in between
 *   waits and is folded into the next banner. The demo's auto-replies and an
 *   organizer posting three corrections in a minute make one banner, not a
 *   stream of them.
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

/** At most one banner in this long, however many arrive. */
export const BANNER_MIN_GAP_MS = 30_000;

export interface BannerPlan {
  /** The one banner to show now, or null. */
  show: BannerItem | null;
  /**
   * A mark to store now, or null to leave it. Set on the first entry, so
   * everything already there is seen without a banner.
   */
  mark: number | null;
  /** When to plan again because the gap held something back; null if nothing waits. */
  retryAtMs: number | null;
}

type Timed = BannerItem & { createdAtMs: number };

function timedOnly(items: readonly BannerItem[]): Timed[] {
  return items.filter(
    (i): i is Timed => typeof i.createdAtMs === 'number' && Number.isFinite(i.createdAtMs),
  );
}

/**
 * Decide what to show for a delivery of the announcement list. Run on every
 * delivery, on every return to the foreground and when `retryAtMs` comes.
 *
 * `items` is null until the list has been delivered once. `mark` is the
 * stored mark, or null on this account's first entry to this conference on
 * this phone. `skip` holds ids on screen. `lastShownAtMs` is when the last
 * banner went up.
 */
export function planBanners(input: {
  items: readonly BannerItem[] | null;
  mark: number | null;
  nowMs: number;
  skip?: ReadonlySet<string>;
  lastShownAtMs?: number | null;
}): BannerPlan {
  const none: BannerPlan = { show: null, mark: null, retryAtMs: null };
  if (input.items === null) return none;
  const timed = timedOnly(input.items);

  if (input.mark === null) {
    return { ...none, mark: timed.reduce((m, i) => Math.max(m, i.createdAtMs), 0) };
  }

  const waiting = timed
    .filter((i) => i.createdAtMs > input.mark! && !input.skip?.has(i.id))
    .sort((a, b) => a.createdAtMs - b.createdAtMs);
  if (waiting.length === 0) return none;

  const last = input.lastShownAtMs ?? null;
  if (last !== null && input.nowMs - last < BANNER_MIN_GAP_MS) {
    return { ...none, retryAtMs: last + BANNER_MIN_GAP_MS };
  }

  const newest = waiting[waiting.length - 1];
  const folded = waiting.length - 1;
  return { show: folded > 0 ? { ...newest, more: folded } : newest, mark: null, retryAtMs: null };
}

/** The mark once `item` has been shown; it covers what "+N more" folded in. Never moves backwards. */
export function markAfterShow(mark: number | null, item: BannerItem): number | null {
  if (typeof item.createdAtMs !== 'number') return mark;
  return Math.max(mark ?? 0, item.createdAtMs);
}

/** "+2 more in Announcements". */
export function moreLabel(more: number | undefined): string {
  return more && more > 0 ? `+${more} more in Announcements` : '';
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
