/**
 * How form screens behave with the keyboard (T539), as plain data so it is
 * tested without a phone.
 *
 * The owner on build 8: "typing the boxes is glitchy, specifically how it
 * moves up, and then clicking on the background kind of brings it down". The
 * profile sheet scrolled Name to the top on every focus, whatever field was
 * focused, and tapping outside closed the keyboard with a jump back. Now every
 * form does what iOS's own forms do:
 *
 * - nothing on the screen moves by itself except the scroll content, and only
 *   as far as it takes to put the focused field (and, on sign-in, its button)
 *   just above the keyboard (`scrollDelta`);
 * - dragging the content down pulls the keyboard down with the finger
 *   (`keyboardDismissMode: 'interactive'`);
 * - a tap on empty space closes the keyboard and keeps the scroll where it is;
 * - Next moves to the following field and the last one says Done.
 */

/** The ScrollView props every keyboard form uses. */
export function keyboardScrollProps(os: string) {
  return {
    keyboardShouldPersistTaps: 'handled' as const,
    keyboardDismissMode: (os === 'ios' ? 'interactive' : 'on-drag') as 'interactive' | 'on-drag',
    // iOS insets the scroll view by the keyboard natively and animates it with
    // the keys, so no view slides and nothing is padded by hand.
    automaticallyAdjustKeyboardInsets: os === 'ios',
  };
}

/** Space left between the bottom of what is revealed and the top of the keys. */
export const REVEAL_MARGIN = 16;

/**
 * How far to scroll (positive: content moves up) so that the span
 * `[targetTop, targetBottom]` sits inside the visible part of the scroll view,
 * in window coordinates. 0 when it already does: a field that is already
 * visible never moves.
 *
 * The visible part is the scroll view's frame cut off at the keyboard's top.
 * A span taller than that keeps its top in view, so the field being typed in
 * is never the part pushed off screen.
 */
export function scrollDelta(input: {
  targetTop: number;
  targetBottom: number;
  viewTop: number;
  viewBottom: number;
  /** The keyboard's top edge in the window, or null when it is down. */
  keyboardTop: number | null;
  margin?: number;
}): number {
  const margin = input.margin ?? REVEAL_MARGIN;
  const visibleTop = input.viewTop + margin;
  const visibleBottom =
    Math.min(input.viewBottom, input.keyboardTop ?? Number.POSITIVE_INFINITY) - margin;
  if (visibleBottom <= visibleTop) return 0;
  if (input.targetTop < visibleTop) return Math.round(input.targetTop - visibleTop);
  if (input.targetBottom <= visibleBottom) return 0;
  const down = input.targetBottom - visibleBottom;
  // Never push the top of the span above the visible area.
  const room = input.targetTop - visibleTop;
  return Math.round(Math.min(down, room));
}

/** The return key for field `index` of `count`: Next until the last, which is Done. */
export function returnKeyFor(index: number, count: number): 'next' | 'done' {
  return index < count - 1 ? 'next' : 'done';
}
