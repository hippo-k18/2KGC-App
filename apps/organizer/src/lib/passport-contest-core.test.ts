import { describe, expect, it } from 'vitest';
import {
  codesByBooth,
  completionCsv,
  contestBooths,
  contestEntrants,
  contestTotals,
  parseWinnerCount,
  sortContestBooths,
} from './passport-contest-core';

describe('contestBooths (T566)', () => {
  it('is every listed exhibitor, sponsor or not, once, in floor order', () => {
    const booths = contestBooths(
      [
        { id: 'acme', name: 'Acme', tier: 'gold', boothLocation: '10' },
        { id: 'logo-only', name: 'Logo Only', tier: 'silver' },
        { id: 'gone', name: 'Gone', tier: 'gold', boothLocation: '3', hidden: true },
        { id: 'both', name: 'Both', tier: 'gold' },
      ],
      [
        { id: 'both', name: 'Both', boothNumber: '2' },
        { id: 'solo', name: 'Solo', boothNumber: 'A1' },
        { id: 'gone', name: 'Gone', boothNumber: '3' },
      ],
    );
    expect(booths.map((b) => [b.id, b.booth, b.kind])).toEqual([
      ['both', '2', 'sponsor'],
      ['acme', '10', 'sponsor'],
      ['solo', 'A1', 'exhibitor'],
    ]);
  });

  it('sorts numbered booths numerically, then labelled ones, then none', () => {
    const out = sortContestBooths([
      { name: 'b', booth: '10' },
      { name: 'a' },
      { name: 'c', booth: '2' },
      { name: 'd', booth: 'B2' },
    ]);
    expect(out.map((b) => b.name)).toEqual(['c', 'b', 'd', 'a']);
  });
});

describe('codesByBooth', () => {
  it('keeps the newest code when a booth somehow has two', () => {
    const m = codesByBooth([
      { code: 'AAAAAAAA', boothId: 'x', createdAt: 1 },
      { code: 'BBBBBBBB', boothId: 'x', createdAt: 5 },
      { code: 'CCCCCCCC', boothId: 'y' },
    ]);
    expect(m.get('x')).toBe('BBBBBBBB');
    expect(m.get('y')).toBe('CCCCCCCC');
  });
});

describe('contestTotals', () => {
  it('counts scanned and carried-over stamps apart, and finishers on scans only', () => {
    const booths = [
      { id: 'a', name: 'A', kind: 'sponsor' as const },
      { id: 'b', name: 'B', kind: 'exhibitor' as const },
    ];
    const entrants = contestEntrants(
      [
        { uid: 'u1', boothId: 'a', source: 'scan', at: 1 },
        { uid: 'u1', boothId: 'b', source: 'scan', at: 2 },
        { uid: 'u2', boothId: 'a', source: 'device' },
        { uid: 'u2', boothId: 'b', source: 'scan', at: 3 },
        { uid: 'u3', boothId: 'removed', source: 'scan', at: 4 },
      ],
      booths,
    );
    const t = contestTotals(booths, new Map([['a', 'ABCDEFGH']]), entrants);
    expect(t).toEqual({ booths: 2, boothsWithCode: 1, entrants: 2, finishers: 1, scanned: 3, carried: 1 });
  });
});

describe('completionCsv', () => {
  it('writes one row per person, guarded against formulas', () => {
    const csv = completionCsv(
      [{ uid: 'u', name: '=cmd', email: 'a@b.co', stamped: 2, of: 3, finished: false, carried: 1 }],
      'America/New_York',
    );
    expect(csv).toContain('Name,Email,Booths scanned');
    expect(csv).toContain('\t=cmd');
    expect(csv).toContain(',2,3,No,1,');
  });
});

describe('parseWinnerCount', () => {
  it('takes a whole number from 1', () => {
    expect(parseWinnerCount('3')).toBe(3);
    expect(parseWinnerCount('0')).toBeNull();
    expect(parseWinnerCount('1.5')).toBeNull();
    expect(parseWinnerCount('')).toBeNull();
    expect(parseWinnerCount(undefined)).toBeNull();
  });
});
