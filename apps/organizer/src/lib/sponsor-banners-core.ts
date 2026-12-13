/**
 * Advanced Banners (T566, B4): reading the form, and what the list shows.
 * Pure, so it is tested without Firestore; `sponsor-banners.ts` writes.
 */

import {
  BANNER_ALT_MAX,
  BANNER_PLACEMENTS,
  BANNER_PLACEMENT_LABEL,
  BANNER_WEIGHT_MAX,
  BANNER_WEIGHT_MIN,
  bannerIsLive,
  cleanDay,
  isBannerPlacement,
  leaderboardClash,
  rotationShares,
  type BannerPlacement,
  type BannerRow,
} from '@kgc/shared';

/** What the form posts, cleaned. `imageURL` is added by the action after the upload. */
export interface BannerInput {
  sponsorId: string;
  alt?: string;
  link: 'sponsor' | 'url';
  url?: string;
  placements: BannerPlacement[];
  /** Undefined means "by tier". */
  weight?: number;
  startsOn?: string;
  endsOn?: string;
  active: boolean;
}

export interface ParsedBanner {
  input: BannerInput;
  fieldErrors: Record<string, string>;
}

type Get = (key: string) => string | string[] | undefined;

/** From a FormData, or anything that answers `get` and `getAll`. */
export function formGetter(form: { get(k: string): unknown; getAll(k: string): unknown[] }): Get {
  return (key) => {
    if (key === 'placements') return form.getAll(key).map(String);
    const v = form.get(key);
    return v == null ? undefined : String(v);
  };
}

export function parseBannerForm(get: Get, sponsorIds: ReadonlySet<string>): ParsedBanner {
  const s = (k: string) => {
    const v = get(k);
    return (Array.isArray(v) ? v[0] : v ?? '').trim();
  };
  const fieldErrors: Record<string, string> = {};

  const sponsorId = s('sponsorId');
  if (!sponsorIds.has(sponsorId)) fieldErrors.sponsorId = 'Choose the sponsor this banner is for.';

  const alt = s('alt');
  if (alt.length > BANNER_ALT_MAX) fieldErrors.alt = `Keep the description under ${BANNER_ALT_MAX} characters.`;

  const link = s('link') === 'url' ? 'url' : 'sponsor';
  const url = s('url');
  if (link === 'url') {
    if (!url) fieldErrors.url = 'Enter the web address the banner opens.';
    else if (!/^https:\/\/[^\s/]+\.[^\s]+$/i.test(url)) fieldErrors.url = 'Use a full https:// address.';
  }

  const rawPlacements = get('placements');
  const list = Array.isArray(rawPlacements) ? rawPlacements : rawPlacements ? [rawPlacements] : [];
  const placements = BANNER_PLACEMENTS.filter((p) => list.includes(p));
  if (list.some((p) => !isBannerPlacement(p))) fieldErrors.placements = 'One of those placements is not known.';
  else if (placements.length === 0) fieldErrors.placements = 'Choose at least one placement.';

  const w = s('weight');
  let weight: number | undefined;
  if (w) {
    const n = Number(w);
    if (!Number.isInteger(n) || n < BANNER_WEIGHT_MIN || n > BANNER_WEIGHT_MAX) {
      fieldErrors.weight = `A whole number from ${BANNER_WEIGHT_MIN} to ${BANNER_WEIGHT_MAX}, or leave it blank to use the tier.`;
    } else weight = n;
  }

  const startsRaw = s('startsOn');
  const endsRaw = s('endsOn');
  const startsOn = cleanDay(startsRaw);
  const endsOn = cleanDay(endsRaw);
  if (startsRaw && !startsOn) fieldErrors.startsOn = 'That is not a date.';
  if (endsRaw && !endsOn) fieldErrors.endsOn = 'That is not a date.';
  if (startsOn && endsOn && endsOn < startsOn) fieldErrors.endsOn = 'The end date is before the start date.';

  return {
    input: {
      sponsorId,
      ...(alt ? { alt } : {}),
      link,
      ...(link === 'url' && url ? { url } : {}),
      placements,
      ...(weight != null ? { weight } : {}),
      ...(startsOn ? { startsOn } : {}),
      ...(endsOn ? { endsOn } : {}),
      active: get('active') === 'on',
    },
    fieldErrors,
  };
}

/** The sentence an organizer reads when the leaderboard is taken. */
export function clashMessage(
  banners: readonly BannerRow[],
  candidate: Parameters<typeof leaderboardClash>[1],
  sponsorName: (id: string) => string,
): string | null {
  const other = leaderboardClash(banners, candidate);
  if (!other) return null;
  const when =
    other.startsOn || other.endsOn
      ? ` from ${other.startsOn ?? 'the start'} to ${other.endsOn ?? 'the end'}`
      : '';
  return (
    `The leaderboard is sold to one sponsor at a time, and ${sponsorName(other.sponsorId)} has it${when}. ` +
    'Pause their banner, change the dates so they do not overlap, or untick Leaderboard sponsorship.'
  );
}

export type BannerStatus = 'Live' | 'Scheduled' | 'Paused' | 'Ended';

export function bannerStatus(b: Pick<BannerRow, 'active' | 'startsOn' | 'endsOn'>, day: string): BannerStatus {
  if (!b.active) return 'Paused';
  if (b.endsOn && day > b.endsOn) return 'Ended';
  if (b.startsOn && day < b.startsOn) return 'Scheduled';
  return 'Live';
}

/**
 * Each live banner's share of each placement's rotation today, as the app
 * computes it: `weight` over the sum of the weights in that placement.
 */
export function placementShares(
  banners: readonly BannerRow[],
  weightOf: (b: BannerRow) => number,
  day: string,
  listed?: ReadonlySet<string>,
): Map<BannerPlacement, Map<string, number>> {
  const out = new Map<BannerPlacement, Map<string, number>>();
  for (const p of BANNER_PLACEMENTS) {
    const here = banners.filter(
      (b) => b.placements.includes(p) && bannerIsLive(b, day) && (!listed || listed.has(b.sponsorId)),
    );
    if (here.length) out.set(p, rotationShares(here.map((b) => ({ id: b.id, weight: weightOf(b) }))));
  }
  return out;
}

export function placementLabel(p: BannerPlacement): string {
  return BANNER_PLACEMENT_LABEL[p];
}
