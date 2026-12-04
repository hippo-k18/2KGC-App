import { describe, expect, it } from 'vitest';

import { buttonLabel, countSuffix, panelPlacement, toggleOption } from './dropdown-core';

const options = [
  { id: 'a', label: 'Knowledge Graphs', count: 12 },
  { id: 'b', label: 'RAG', count: 4 },
  { id: 'c', label: 'Ontologies' },
];

describe('toggleOption', () => {
  it('ticks and unticks in multi mode', () => {
    expect(toggleOption([], 'a', 'multi')).toEqual(['a']);
    expect(toggleOption(['a', 'b'], 'a', 'multi')).toEqual(['b']);
  });
  it('keeps the listed order whatever order they were ticked in', () => {
    expect(toggleOption(['c'], 'a', 'multi', ['a', 'b', 'c'])).toEqual(['a', 'c']);
  });
  it('replaces in single mode, and a second tap on the same one clears', () => {
    expect(toggleOption(['a'], 'b', 'single')).toEqual(['b']);
    expect(toggleOption(['b'], 'b', 'single')).toEqual([]);
  });
  it('does not mutate its input', () => {
    const before = ['a'];
    toggleOption(before, 'b', 'multi');
    expect(before).toEqual(['a']);
  });
});

describe('buttonLabel', () => {
  it('reads All with nothing ticked, the name with one, noun and badge with more', () => {
    expect(buttonLabel(options, [], 'All tracks', 'Tracks')).toEqual({ text: 'All tracks', badge: null });
    expect(buttonLabel(options, ['b'], 'All tracks', 'Tracks')).toEqual({ text: 'RAG', badge: null });
    expect(buttonLabel(options, ['a', 'c'], 'All tracks', 'Tracks')).toEqual({ text: 'Tracks', badge: 2 });
  });
  it('ignores ids that are no longer offered', () => {
    expect(buttonLabel(options, ['gone'], 'All', 'Tracks')).toEqual({ text: 'All', badge: null });
  });
});

describe('countSuffix', () => {
  it('formats counts and leaves out missing ones', () => {
    expect(countSuffix(12)).toBe(' (12)');
    expect(countSuffix(0)).toBe(' (0)');
    expect(countSuffix(undefined)).toBe('');
    expect(countSuffix(Number.NaN)).toBe('');
  });
});

describe('panelPlacement', () => {
  const screen = { width: 390, height: 844 };
  const insets = { top: 59, bottom: 34 };

  it('hangs below the button, left-aligned with it', () => {
    const p = panelPlacement({ anchor: { x: 16, y: 200, width: 120, height: 34 }, screen, insets, width: 300 });
    expect(p.direction).toBe('down');
    expect(p.top).toBe(240);
    expect(p.left).toBe(16);
    expect(p.width).toBe(300);
    expect(p.maxHeight).toBeGreaterThan(300);
  });
  it('stays inside the right margin', () => {
    const p = panelPlacement({ anchor: { x: 300, y: 200, width: 80, height: 34 }, screen, insets, width: 300 });
    expect(p.left + p.width).toBeLessThanOrEqual(screen.width - 12);
  });
  it('never wider than the screen allows', () => {
    const p = panelPlacement({ anchor: { x: 0, y: 100, width: 80, height: 34 }, screen: { width: 320, height: 640 }, insets, width: 400 });
    expect(p.width).toBe(296);
    expect(p.left).toBe(12);
  });
  it('opens upward near the foot of the screen', () => {
    const p = panelPlacement({ anchor: { x: 16, y: 720, width: 120, height: 34 }, screen, insets, width: 300 });
    expect(p.direction).toBe('up');
    expect(p.bottom).toBe(844 - 714);
    expect(p.top).toBeUndefined();
  });
});
