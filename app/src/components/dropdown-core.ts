/**
 * The arithmetic behind `DropdownFilter`: which options are ticked, what the
 * button says, and where the panel goes on screen. Kept out of the component
 * so it can be tested without React Native.
 */

export interface DropdownOption {
  id: string;
  label: string;
  /** A colour dot before the label (a track colour). */
  color?: string;
  /** Shown after the label as "(12)". Absent means no count. */
  count?: number;
}

export type DropdownMode = 'multi' | 'single';

/**
 * Tap an option. In multi mode it toggles in place, keeping the order the
 * options were listed in. In single mode it becomes the only one, and
 * tapping the selected one again clears it (back to "All").
 */
export function toggleOption(
  selected: readonly string[],
  id: string,
  mode: DropdownMode,
  order: readonly string[] = [],
): string[] {
  if (mode === 'single') return selected.length === 1 && selected[0] === id ? [] : [id];
  const next = selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id];
  if (!order.length) return next;
  return [...next].sort((a, b) => rank(order, a) - rank(order, b));
}

function rank(order: readonly string[], id: string) {
  const i = order.indexOf(id);
  return i === -1 ? Number.MAX_SAFE_INTEGER : i;
}

/**
 * The button's text: the "all" label with nothing ticked, the option's own
 * name with one, and the noun with a count badge beside it for several.
 */
export function buttonLabel(
  options: readonly DropdownOption[],
  selected: readonly string[],
  allLabel: string,
  noun: string,
): { text: string; badge: number | null } {
  const names = options.filter((o) => selected.includes(o.id)).map((o) => o.label);
  if (!names.length) return { text: allLabel, badge: null };
  if (names.length === 1) return { text: names[0], badge: null };
  return { text: noun, badge: names.length };
}

/** "(12)", or nothing when the option carries no count. */
export function countSuffix(count: number | undefined): string {
  return typeof count === 'number' && Number.isFinite(count) ? ` (${Math.max(0, Math.round(count))})` : '';
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Where the panel sits: hanging from the button's bottom edge, left-aligned
 * with it, clamped inside the screen's side margins, and no taller than the
 * room left above the bottom inset. If there is not enough room below for a
 * useful panel (less than `minHeight`) it opens upward instead, so a button
 * near the foot of the screen still works.
 */
export function panelPlacement({
  anchor,
  screen,
  insets,
  width,
  gap = 6,
  margin = 12,
  minHeight = 180,
  maxHeight = 440,
}: {
  anchor: Rect;
  screen: { width: number; height: number };
  insets: { top: number; bottom: number };
  width: number;
  gap?: number;
  margin?: number;
  minHeight?: number;
  maxHeight?: number;
}): {
  left: number;
  /** Set when the panel opens downward. */
  top?: number;
  /** Set when it opens upward: distance from the screen's bottom edge. */
  bottom?: number;
  width: number;
  maxHeight: number;
  direction: 'down' | 'up';
} {
  const w = Math.min(width, screen.width - margin * 2);
  const left = Math.max(margin, Math.min(anchor.x, screen.width - margin - w));
  const below = screen.height - insets.bottom - margin - (anchor.y + anchor.height + gap);
  const above = anchor.y - gap - insets.top - margin;
  if (below >= minHeight || below >= above) {
    return {
      left,
      top: anchor.y + anchor.height + gap,
      width: w,
      maxHeight: Math.max(0, Math.min(maxHeight, below)),
      direction: 'down',
    };
  }
  const h = Math.max(0, Math.min(maxHeight, above));
  return { left, bottom: screen.height - (anchor.y - gap), width: w, maxHeight: h, direction: 'up' };
}
