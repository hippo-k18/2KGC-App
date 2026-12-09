import { describe, expect, it } from 'vitest';

import {
  buildThread,
  focusAfterReply,
  threadRows,
  toggleCollapsed,
  type ThreadRow,
} from './thread-core';

type R = { id: string; parentId?: string | null };

/** "a", "a>b" … as rows: reply ids with their depth, and continue links. */
const shape = (rows: ThreadRow<R>[]) =>
  rows.map((r) =>
    r.kind === 'reply'
      ? `${'  '.repeat(r.depth)}${r.node.reply.id}${r.collapsed ? ' [+]' : ''}`
      : `${'  '.repeat(r.depth)}continue ${r.parentId} (${r.count})`,
  );

const replies: R[] = [
  { id: 'a' },
  { id: 'b' },
  { id: 'a1', parentId: 'a' },
  { id: 'a1x', parentId: 'a1' },
  { id: 'a1x1', parentId: 'a1x' },
  { id: 'a1x1z', parentId: 'a1x1' },
  { id: 'a2', parentId: 'a' },
  { id: 'b1', parentId: 'b' },
];

describe('buildThread', () => {
  it('nests replies under their parents and keeps sibling order', () => {
    const roots = buildThread(replies);
    expect(roots.map((r) => r.reply.id)).toEqual(['a', 'b']);
    expect(roots[0].children.map((c) => c.reply.id)).toEqual(['a1', 'a2']);
    expect(roots[0].descendants).toBe(5);
    expect(roots[1].descendants).toBe(1);
  });

  it('shows a reply whose parent is missing as a top-level reply', () => {
    const roots = buildThread<R>([{ id: 'x', parentId: 'gone' }, { id: 'y', parentId: 'x' }]);
    expect(roots.map((r) => r.reply.id)).toEqual(['x']);
    expect(roots[0].children.map((c) => c.reply.id)).toEqual(['y']);
  });

  it('treats a reply to itself, or a loop, as top level rather than losing it', () => {
    const roots = buildThread<R>([
      { id: 's', parentId: 's' },
      { id: 'p', parentId: 'q' },
      { id: 'q', parentId: 'p' },
    ]);
    const all = threadRows(roots).map((r) => (r.kind === 'reply' ? r.node.reply.id : r.parentId));
    expect(all.sort()).toEqual(['p', 'q', 's']);
  });

  it('keeps old replies with no parentId at the top level', () => {
    expect(buildThread<R>([{ id: 'old' }, { id: 'n', parentId: null }]).length).toBe(2);
  });
});

describe('threadRows', () => {
  it('indents two levels, then hides the rest behind Continue thread', () => {
    expect(shape(threadRows(buildThread(replies)))).toEqual([
      'a',
      '  a1',
      '    a1x',
      '      continue a1x (2)',
      '  a2',
      'b',
      '  b1',
    ]);
  });

  it('opens a branch on its own for Continue thread', () => {
    expect(shape(threadRows(buildThread(replies), { focus: 'a1x' }))).toEqual([
      'a1x',
      '  a1x1',
      '    a1x1z',
    ]);
  });

  it('falls back to the whole thread when the focused reply is gone', () => {
    expect(threadRows(buildThread(replies), { focus: 'nope' }).length).toBe(7);
  });

  it('folds a branch away and back', () => {
    let collapsed = toggleCollapsed(new Set(), 'a');
    expect(shape(threadRows(buildThread(replies), { collapsed }))).toEqual(['a [+]', 'b', '  b1']);
    collapsed = toggleCollapsed(collapsed, 'a');
    expect(threadRows(buildThread(replies), { collapsed }).length).toBe(7);
  });

  it('does not mark a reply with no replies as collapsed', () => {
    const rows = threadRows(buildThread(replies), { collapsed: new Set(['a2']) });
    const a2 = rows.find((r) => r.kind === 'reply' && r.node.reply.id === 'a2');
    expect(a2 && a2.kind === 'reply' && a2.collapsed).toBe(false);
  });
});

describe('focusAfterReply', () => {
  const roots = buildThread(replies);
  it('stays put when the new reply will show in the current view', () => {
    expect(focusAfterReply(roots, 'a', null)).toBeNull();
    expect(focusAfterReply(roots, 'a1', null)).toBeNull();
  });

  it('opens the parent when the new reply would be past the indent cap', () => {
    expect(focusAfterReply(roots, 'a1x', null)).toBe('a1x');
    expect(focusAfterReply(roots, 'a1x1', 'a1x')).toBe('a1x');
    expect(focusAfterReply(roots, 'a1x1z', 'a1x')).toBe('a1x1z');
  });
});
