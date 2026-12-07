import { Timestamp } from 'firebase/firestore';
import { describe, expect, it } from 'vitest';

import { keysToClearOnSignOut } from '@/lib/auth/sign-out-cleanup-core';

import { parseSnapshot, serialiseSnapshot, snapshotKey, SNAPSHOT_MAX_CHARS } from './snapshot-cache-core';

const ts = (s: number, n: number) => new Timestamp(s, n);

describe('snapshot cache (T539)', () => {
  it('round-trips rows, Timestamps included, nested too', () => {
    const rows = [
      { id: 'a', title: 'Keynote', startsAt: new Timestamp(1_800_000_000, 5), meta: { at: new Timestamp(1, 2) } },
      { id: 'b', title: 'Lunch', startsAt: null },
    ];
    const back = parseSnapshot<(typeof rows)[number]>(serialiseSnapshot(rows, 42), ts)!;
    expect(back.savedAtMs).toBe(42);
    expect(back.rows[0].startsAt).toBeInstanceOf(Timestamp);
    expect((back.rows[0].startsAt as Timestamp).toMillis()).toBe(rows[0].startsAt!.toMillis());
    expect(back.rows[0].meta?.at).toBeInstanceOf(Timestamp);
    expect(back.rows[1]).toEqual(rows[1]);
  });

  it('keeps nothing too large for a storage row', () => {
    const big = [{ body: 'x'.repeat(SNAPSHOT_MAX_CHARS) }];
    expect(serialiseSnapshot(big, 1)).toBeNull();
  });

  it('reads garbage as nothing stored', () => {
    expect(parseSnapshot(null, ts)).toBeNull();
    expect(parseSnapshot('not json', ts)).toBeNull();
    expect(parseSnapshot('{"rows":1}', ts)).toBeNull();
  });

  it('is cleared on sign-out in both conferences', () => {
    const live = snapshotKey('u1', 'sessions');
    expect(keysToClearOnSignOut([live, `demo:${live}`, 'kgc.conference.v1'])).toEqual([live, `demo:${live}`]);
  });
});
