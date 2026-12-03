import { afterEach, describe, expect, it, vi } from 'vitest';

import { withDeadline } from './deadline';

afterEach(() => vi.useRealTimers());

describe('withDeadline', () => {
  it('passes a result through before the deadline', async () => {
    await expect(withDeadline(Promise.resolve(7), 1000, () => new Error('late'))).resolves.toBe(7);
  });

  it('passes an error through before the deadline', async () => {
    await expect(withDeadline(Promise.reject(new Error('boom')), 1000, () => new Error('late'))).rejects.toThrow('boom');
  });

  it('rejects at the deadline when the promise never settles, and calls onTimeout once', async () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn(() => new Error('late'));
    const p = withDeadline(new Promise<never>(() => {}), 60_000, onTimeout);
    const caught = p.catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(onTimeout).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(caught).resolves.toBe('late');
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it('a settle after the deadline changes nothing', async () => {
    vi.useFakeTimers();
    let resolveLate!: (v: number) => void;
    const p = withDeadline(new Promise<number>((r) => (resolveLate = r)), 10, () => new Error('late'));
    const caught = p.catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(10);
    resolveLate(1);
    await expect(caught).resolves.toBe('late');
  });
});
