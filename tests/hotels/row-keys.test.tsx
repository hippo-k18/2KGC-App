/**
 * T614: removing a hotel left its confirm panel open on the hotel that slid up
 * into its place, so a second click removed that one too. Rows were keyed by
 * position. These pin that the table keys rows by the ids it is given, and that
 * every table on the Hotels screen gives them.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { Table } from '@/app/(dash)/ui';

function rowKeys(node: ReactNode): (string | null)[] {
  const out: (string | null)[] = [];
  const walk = (n: ReactNode) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!isValidElement(n)) return;
    const el = n as ReactElement<{ role?: string; children?: ReactNode }>;
    if (el.props.role === 'row' && el.key !== null && !String(el.props.children).includes('columnheader')) out.push(el.key);
    walk(el.props.children);
  };
  walk(node);
  return out;
}

const cols = [{ key: 'h', label: 'Hotel' }];
const rows = (names: string[]) => names.map((n) => [n]);

describe('Table row keys', () => {
  it('keys each row by its id, so a row keeps its own state when one above it goes', () => {
    const before = rowKeys(Table({ cols, rows: rows(['A', 'B', 'C']), rowKeys: ['a', 'b', 'c'] }));
    const after = rowKeys(Table({ cols, rows: rows(['B', 'C']), rowKeys: ['b', 'c'] }));
    expect(before).toEqual(['a', 'b', 'c']);
    // B keeps key `b`: React keeps B's own DOM (closed panel) instead of giving it A's.
    expect(after).toEqual(['b', 'c']);
  });

  it('still keys by position where no ids are given', () => {
    expect(rowKeys(Table({ cols, rows: rows(['A', 'B']) }))).toEqual(['0', '1']);
  });
});

describe('the Hotels screen', () => {
  it('passes hotel ids to every table, and keys the edit form by hotel', () => {
    const dir = resolve(__dirname, '../../apps/organizer/src/app/(dash)/content/hotels');
    const list = readFileSync(resolve(dir, 'hotel-list.tsx'), 'utf8');
    const tables = list.split('<Table').length - 1;
    expect(tables).toBeGreaterThan(0);
    expect(list.split('<Table\n        rowKeys={hotels.map((h) => h.id)}').length - 1).toBe(tables);
    expect(readFileSync(resolve(dir, 'page.tsx'), 'utf8')).toContain("<HotelForm key={editing?.id ?? 'new'}");
  });
});
