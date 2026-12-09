/**
 * The arithmetic behind the collapsing large title, kept free of React and
 * Reanimated so it can be tested on its own.
 *
 * The tab header sits above the list, not inside it, so the search, segment
 * and chip rows stay pinned. Collapsing the title therefore makes the list
 * taller, which shortens how far it can scroll. On a list only a little longer
 * than the screen that feedback would fight itself: scroll to the end, the
 * title collapses, the end moves up, the offset clamps, the title opens again.
 * So the title only collapses on a list with room to spare, judged with some
 * hysteresis so the decision does not flip while the header is half closed.
 *
 * ## Why the transition has its own distance (T498)
 *
 * The title block is only a little taller than the compact bar, because the
 * round buttons sit beside the title rather than above it: on most tabs it
 * shrinks by about 9 pt. The transition used to run over exactly that, so the
 * large title vanished and the small one appeared within a few points of
 * scroll, which read as a snap. Now the morph runs over `MORPH_DISTANCE` of
 * scroll whatever the block's height, and the block shrinks in step with it.
 * The large title shrinks and glides to the centre of the bar, and the small
 * title crossfades in over the last part, where the two sit on top of each
 * other.
 */

/** Height of the compact bar the title collapses into, as iOS draws it. */
export const COMPACT_BAR = 44;

/** Points of scroll the large-to-small transition takes. */
export const MORPH_DISTANCE = 52;

/** Font sizes of the two titles (`largeTitle` and `title3` in text.tsx). */
export const LARGE_TITLE_SIZE = 34;
export const COMPACT_TITLE_SIZE = 17;

/** How far the title block can shrink: its open height down to the compact bar. */
export function collapseDistance(expandedHeight: number, compact = COMPACT_BAR): number {
  if (!Number.isFinite(expandedHeight)) return 0;
  return Math.max(0, Math.round(expandedHeight - compact));
}

/**
 * Whether the title may collapse, given how far the list can scroll right now
 * (`content - viewport`, measured with the header as it currently is).
 *
 * The morph needs `MORPH_DISTANCE` of travel, and collapsing takes `distance`
 * of range away. It switches on when the list can scroll the morph plus twice
 * the distance with the title open, and off only when less than the morph
 * plus one distance is left, so a list that qualified stays on once collapsed.
 */
export function canCollapse(wasEnabled: boolean, scrollRange: number, distance: number): boolean {
  'worklet';
  if (!(distance > 0) || !Number.isFinite(scrollRange)) return false;
  return wasEnabled
    ? scrollRange >= MORPH_DISTANCE + distance
    : scrollRange >= MORPH_DISTANCE + distance * 2;
}

/**
 * 0 open, 1 collapsed, over `MORPH_DISTANCE` of scroll. Pulling down past the
 * top (iOS bounce) stays open.
 */
export function collapseProgress(offset: number, distance: number, enabled: boolean): number {
  'worklet';
  if (!enabled || !(distance > 0)) return 0;
  const p = offset / MORPH_DISTANCE;
  return p <= 0 ? 0 : p >= 1 ? 1 : p;
}

export interface TitleGeometry {
  /** Width of the header. */
  width: number;
  /** Left inset of the large title. */
  gutter: number;
  /** Measured width and height of the large title's text. */
  titleWidth: number;
  titleHeight: number;
  /** The block's open height and how far it shrinks. */
  expanded: number;
  distance: number;
}

export interface TitleFrame {
  /** Height of the clipped title block. */
  blockHeight: number;
  large: { opacity: number; scale: number; translateX: number; translateY: number };
  /** The eyebrow over the large title (Home's date). */
  eyebrowOpacity: number;
  compact: { opacity: number };
  /** The hairline under the pinned rows. */
  rule: number;
}

function lerp(a: number, b: number, t: number): number {
  'worklet';
  return a + (b - a) * t;
}

/** `t` mapped from [from, to] onto [0, 1], clamped. */
function ramp(t: number, from: number, to: number): number {
  'worklet';
  if (to <= from) return t >= to ? 1 : 0;
  const v = (t - from) / (to - from);
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

/** Ease in and out, so the glide starts and lands softly. */
function smooth(t: number): number {
  'worklet';
  return t * t * (3 - 2 * t);
}

/**
 * Where everything in the header is at progress `p`.
 *
 * The large title is anchored at the bottom left of the block, which shrinks
 * with `p`. At `p = 1` it has been scaled to the compact size and moved so its
 * centre is the centre of the compact bar, exactly where the small title is
 * drawn, and the two crossfade over the last 30 percent. Under Reduce Motion
 * nothing moves or scales: the large title fades out over the first half and
 * the small one fades in over the second.
 */
export function titleFrame(p: number, g: TitleGeometry, reduce: boolean): TitleFrame {
  'worklet';
  const t = p <= 0 ? 0 : p >= 1 ? 1 : p;
  const blockHeight = g.expanded > 0 ? g.expanded - t * g.distance : 0;
  if (reduce) {
    return {
      blockHeight,
      large: { opacity: 1 - ramp(t, 0, 0.5), scale: 1, translateX: 0, translateY: 0 },
      eyebrowOpacity: 1 - ramp(t, 0, 0.5),
      compact: { opacity: ramp(t, 0.5, 1) },
      rule: t,
    };
  }
  const e = smooth(t);
  const endScale = COMPACT_TITLE_SIZE / LARGE_TITLE_SIZE;
  const scale = lerp(1, endScale, e);
  // Unknown geometry (first frame, before layout): scale in place only.
  const measured = g.width > 0 && g.titleWidth > 0 && g.titleHeight > 0;
  const endX = measured ? g.width / 2 - g.gutter - (g.titleWidth * endScale) / 2 : 0;
  // The block ends COMPACT_BAR high with the title's bottom on its bottom
  // edge; the bar's centre is half a bar up from there.
  const endY = measured ? (g.titleHeight * endScale) / 2 - COMPACT_BAR / 2 : 0;
  return {
    blockHeight,
    large: {
      opacity: 1 - ramp(t, 0.7, 1),
      scale,
      translateX: e === 0 ? 0 : endX * e,
      translateY: e === 0 ? 0 : endY * e,
    },
    eyebrowOpacity: 1 - ramp(t, 0, 0.35),
    compact: { opacity: ramp(t, 0.7, 1) },
    rule: t,
  };
}
