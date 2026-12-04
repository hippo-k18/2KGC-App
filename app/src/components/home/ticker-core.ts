/**
 * The Home ticker's content and arithmetic, kept apart from the component so
 * it can be tested.
 *
 * The ticker is the scrolling line at the very top of Home. It carries the
 * things worth glancing at in passing, most urgent first: schedule changes
 * to sessions you saved, what is on now, what is next, organizer
 * announcements, then sponsor shout-outs. Every item opens something when tapped.
 */

export type TickerKind = 'change' | 'now' | 'next' | 'announcement' | 'sponsor';

export interface TickerItem {
  id: string;
  kind: TickerKind;
  /** The short word before the text: "Room change", "Now". */
  tag: string;
  text: string;
  /** Where a tap goes: an expo-router path with its params. */
  href: { pathname: string; params?: Record<string, string> };
}

/** Characters before an item's text is cut with an ellipsis. */
export const TICKER_TEXT_MAX = 70;
/** Items on the loop at most; more than this and nobody reads to the end. */
export const TICKER_MAX_ITEMS = 10;
/** Scroll speed in points per second: readable while walking. */
export const TICKER_SPEED = 42;

export function clip(text: string, max = TICKER_TEXT_MAX): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, '')}…`;
}

export function buildTickerItems({
  changes = [],
  now = [],
  next = [],
  announcements = [],
  sponsors = [],
}: {
  changes?: { id: string; title?: string; body?: string; href?: string }[];
  now?: { id: string; title: string; roomName?: string }[];
  /** Sessions coming up, with the time already written ("11:00", "Mon 3 May, 9:00"). */
  next?: { id: string; title: string; when?: string }[];
  announcements?: { id: string; title: string }[];
  sponsors?: { id: string; name: string; tagline?: string; booth?: string }[];
}): TickerItem[] {
  const out: TickerItem[] = [];
  const seen = new Set<string>();
  const push = (item: TickerItem) => {
    const key = `${item.kind}:${item.id}`;
    if (seen.has(key) || !item.text) return;
    seen.add(key);
    out.push(item);
  };

  for (const n of changes) {
    const session = n.href?.startsWith('/agenda/') ? n.href.slice('/agenda/'.length) : '';
    push({
      id: n.id,
      kind: 'change',
      tag: 'Schedule change',
      text: clip(n.body || n.title || ''),
      href: session ? { pathname: '/agenda/[id]', params: { id: session } } : { pathname: '/me/schedule' },
    });
  }
  for (const s of now) {
    push({
      id: s.id,
      kind: 'now',
      tag: 'Now',
      text: clip(s.roomName ? `${s.title}, ${s.roomName}` : s.title),
      href: { pathname: '/agenda/[id]', params: { id: s.id } },
    });
  }
  for (const s of next) {
    push({
      id: s.id,
      kind: 'next',
      tag: 'Next',
      text: clip(s.when ? `${s.when} ${s.title}` : s.title),
      href: { pathname: '/agenda/[id]', params: { id: s.id } },
    });
  }
  for (const a of announcements) {
    push({
      id: a.id,
      kind: 'announcement',
      tag: 'Announcement',
      text: clip(a.title),
      href: { pathname: '/community/announcements' },
    });
  }
  for (const s of sponsors) {
    const where = s.booth ? `, booth ${s.booth}` : '';
    push({
      id: s.id,
      kind: 'sponsor',
      tag: 'Sponsor',
      text: clip(s.tagline ? `${s.name}: ${s.tagline}${where}` : `Visit ${s.name}${where}`),
      href: { pathname: '/people/sponsor/[id]', params: { id: s.id } },
    });
  }
  return out.slice(0, TICKER_MAX_ITEMS);
}

/**
 * Identity of the item list as drawn. When it changes the moving row is
 * mounted afresh (`key` in `ticker.tsx`), because the widths it scrolls by
 * come from `onLayout`, and `onLayout` does not fire again for a View whose
 * size did not change. Resetting the widths in place left them empty for
 * good, and the strip froze at the next session boundary (T495 must fix 1).
 */
export function tickerKey(items: readonly TickerItem[]): string {
  return items.map((i) => `${i.kind}:${i.id}:${i.tag}:${i.text}`).join('|');
}

/** Left inset of the moving row inside the strip; taps are measured from the strip. */
export const TICKER_ROW_INSET = 12;

/** The item under a tap at `locationX` in the strip, allowing for the row's inset. */
export function itemUnderTap(locationX: number, scrolled: number, widths: number[]): number {
  return itemAt(locationX - TICKER_ROW_INSET, scrolled, widths);
}

/**
 * Which item sits under a tap at `x` (points from the strip's left edge),
 * given how far the loop has scrolled and each item's drawn width. The loop
 * is drawn twice end to end, so the position wraps.
 */
export function itemAt(x: number, scrolled: number, widths: number[]): number {
  const total = widths.reduce((a, b) => a + b, 0);
  if (total <= 0 || widths.length === 0) return -1;
  let pos = (((x + scrolled) % total) + total) % total;
  for (let i = 0; i < widths.length; i++) {
    if (pos < widths[i]) return i;
    pos -= widths[i];
  }
  return widths.length - 1;
}

/** Milliseconds for the loop to travel `distance` points at `speed`. */
export function loopDuration(distance: number, speed = TICKER_SPEED): number {
  if (distance <= 0 || speed <= 0) return 0;
  return Math.round((distance / speed) * 1000);
}
