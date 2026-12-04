import { describe, expect, it } from 'vitest';

import {
  buildTickerItems,
  clip,
  itemAt,
  itemUnderTap,
  loopDuration,
  TICKER_MAX_ITEMS,
  TICKER_ROW_INSET,
  TICKER_TEXT_MAX,
  tickerKey,
  type TickerItem,
} from './ticker-core';

describe('buildTickerItems', () => {
  const input = {
    changes: [{ id: 'n1', title: 'Room changed', body: 'Ontologies at scale moved to Bryant Room', href: '/agenda/s9' }],
    now: [{ id: 's1', title: 'GraphRAG in production', roomName: 'Main Stage' }],
    announcements: [{ id: 'a1', title: 'Lunch is served in the Expo Hall' }],
    sponsors: [{ id: 'sp1', name: 'Quillmesh', tagline: 'Live demo every hour', booth: '1' }],
  };

  it('puts schedule changes first, then now, announcements and sponsors', () => {
    expect(buildTickerItems(input).map((i) => i.kind)).toEqual(['change', 'now', 'announcement', 'sponsor']);
  });

  it('links each item to where a tap should go', () => {
    const [change, now, announcement, sponsor] = buildTickerItems(input);
    expect(change.href).toEqual({ pathname: '/agenda/[id]', params: { id: 's9' } });
    expect(now.href).toEqual({ pathname: '/agenda/[id]', params: { id: 's1' } });
    expect(announcement.href).toEqual({ pathname: '/community/announcements' });
    expect(sponsor.href).toEqual({ pathname: '/people/sponsor/[id]', params: { id: 'sp1' } });
  });

  it('writes readable lines', () => {
    const items = buildTickerItems(input);
    expect(items[1].text).toBe('GraphRAG in production, Main Stage');
    expect(items[3].text).toBe('Quillmesh: Live demo every hour, booth 1');
    expect(buildTickerItems({ sponsors: [{ id: 'x', name: 'Fernway' }] })[0].text).toBe('Visit Fernway');
  });

  it('sends a change with no session to My schedule', () => {
    const [item] = buildTickerItems({ changes: [{ id: 'n', body: 'Cancelled' }] });
    expect(item.href).toEqual({ pathname: '/me/schedule' });
  });

  it('drops empty and duplicate items and caps the loop', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `a${i % 20}`, title: i === 3 ? '' : `Note ${i}` }));
    const items = buildTickerItems({ announcements: many });
    expect(items.length).toBe(TICKER_MAX_ITEMS);
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
    expect(items.every((i) => i.text.length > 0)).toBe(true);
  });

  it('is empty with nothing to say', () => {
    expect(buildTickerItems({})).toEqual([]);
  });
});

describe('clip', () => {
  it('leaves short text alone and flattens whitespace', () => {
    expect(clip('  Coffee\n is   ready ')).toBe('Coffee is ready');
  });
  it('cuts long text at a word with an ellipsis', () => {
    const long = 'word '.repeat(40);
    const out = clip(long);
    expect(out.length).toBeLessThanOrEqual(TICKER_TEXT_MAX);
    expect(out.endsWith('word…')).toBe(true);
  });
});

describe('itemAt', () => {
  const widths = [100, 50, 200];
  it('finds the item under a tap', () => {
    expect(itemAt(10, 0, widths)).toBe(0);
    expect(itemAt(120, 0, widths)).toBe(1);
    expect(itemAt(10, 150, widths)).toBe(2);
  });
  it('wraps around the loop', () => {
    expect(itemAt(10, 350, widths)).toBe(0);
    expect(itemAt(0, 340 + 350 * 3, widths)).toBe(2);
  });
  it('copes with nothing measured', () => {
    expect(itemAt(10, 0, [])).toBe(-1);
    expect(itemAt(10, 0, [0, 0])).toBe(-1);
  });
});

describe('loopDuration', () => {
  it('is distance over speed', () => {
    expect(loopDuration(420, 42)).toBe(10000);
    expect(loopDuration(0)).toBe(0);
  });
});

describe('next items', () => {
  it('sit after now and before announcements, with their time first', () => {
    const items = buildTickerItems({
      now: [{ id: 's1', title: 'Opening keynote' }],
      next: [{ id: 's2', title: 'Finding the bottleneck', when: '11:00' }],
      announcements: [{ id: 'a1', title: 'Wifi: KGC-guest' }],
    });
    expect(items.map((i) => i.kind)).toEqual(['now', 'next', 'announcement']);
    expect(items[1].text).toBe('11:00 Finding the bottleneck');
    expect(items[1].tag).toBe('Next');
    expect(items[1].href).toEqual({ pathname: '/agenda/[id]', params: { id: 's2' } });
  });
});

describe('T495 must fix 1: the ticker after its items change', () => {
  const item = (id: string, text: string): TickerItem => ({
    id,
    kind: 'announcement',
    tag: 'News',
    text,
    href: { pathname: '/community' },
  });

  it('gets a new key whenever what it draws changes, so the row is re-measured', () => {
    const a = [item('a1', 'Coffee in the lobby'), item('a2', 'Wifi: KGC')];
    expect(tickerKey(a)).toBe(tickerKey([...a]));
    expect(tickerKey([item('a1', 'Coffee in the foyer'), a[1]])).not.toBe(tickerKey(a));
    expect(tickerKey([a[1], a[0]])).not.toBe(tickerKey(a));
    expect(tickerKey(a.slice(0, 1))).not.toBe(tickerKey(a));
  });

  it('finds the tapped item allowing for the row inset', () => {
    const widths = [100, 100];
    // Just right of the strip edge is still inside the inset, before item 0 starts.
    expect(itemUnderTap(TICKER_ROW_INSET + 99, 0, widths)).toBe(0);
    expect(itemUnderTap(TICKER_ROW_INSET + 101, 0, widths)).toBe(1);
    expect(itemAt(TICKER_ROW_INSET + 99, 0, widths)).toBe(1);
  });
});
