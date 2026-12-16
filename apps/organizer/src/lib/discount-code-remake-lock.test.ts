import { describe, expect, it } from 'vitest';
import { REMAKE_LOCK_MS, remakeLockStep } from './discount-code-remake-lock';

const NOW = 1_800_000_000_000;

describe('one remake at a time per code (T601)', () => {
  it('claims a free code, refuses while one runs, and answers "done" after', () => {
    expect(remakeLockStep(undefined, NOW)).toBe('claimed');
    expect(remakeLockStep({ promoId: 'p', state: 'running', nonce: 'a', startedAtMs: NOW }, NOW + 1000)).toBe('running');
    expect(remakeLockStep({ promoId: 'p', state: 'done', nonce: 'a', startedAtMs: NOW, code: 'ALUMNI' }, NOW + 10 * REMAKE_LOCK_MS)).toBe('done');
  });

  it('takes over a running claim whose request died', () => {
    expect(remakeLockStep({ promoId: 'p', state: 'running', nonce: 'a', startedAtMs: NOW }, NOW + REMAKE_LOCK_MS)).toBe('claimed');
  });
});
