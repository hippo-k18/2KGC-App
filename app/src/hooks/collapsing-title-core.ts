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
 */

/** Height of the compact bar the title collapses into, as iOS draws it. */
export const COMPACT_BAR = 44;

/** How far the title block can shrink: its open height down to the compact bar. */
export function collapseDistance(expandedHeight: number, compact = COMPACT_BAR): number {
  if (!Number.isFinite(expandedHeight)) return 0;
  return Math.max(0, Math.round(expandedHeight - compact));
}

/**
 * Whether the title may collapse, given how far the list can scroll right now
 * (`content - viewport`, measured with the header as it currently is).
 *
 * It switches on only when the list can scroll at least twice the distance with
 * the title open, and off only when less than the distance is left. Fully
 * collapsed, the list is `distance` taller and its range `distance` shorter, so
 * a list that qualified still has a full `distance` of travel and stays on.
 */
export function canCollapse(wasEnabled: boolean, scrollRange: number, distance: number): boolean {
  'worklet';
  if (!(distance > 0) || !Number.isFinite(scrollRange)) return false;
  return wasEnabled ? scrollRange >= distance : scrollRange >= distance * 2;
}

/** 0 open, 1 collapsed. Pulling down past the top (iOS bounce) stays open. */
export function collapseProgress(offset: number, distance: number, enabled: boolean): number {
  'worklet';
  if (!enabled || !(distance > 0)) return 0;
  const p = offset / distance;
  return p <= 0 ? 0 : p >= 1 ? 1 : p;
}
