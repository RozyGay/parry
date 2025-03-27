import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rateLimit } from '../src/index.js';

describe('rateLimit', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('allows burst up to capacity', async () => {
    const rl = rateLimit({ capacity: 3, refillRate: 1 });
    const tasks = Array.from({ length: 3 }, (_, i) =>
      rl.execute(() => Promise.resolve(i)),
    );
    const results = await Promise.all(tasks);
    expect(results).toEqual([0, 1, 2]);
  });

  it('waits for tokens when bucket is empty', async () => {
    const rl = rateLimit({ capacity: 1, refillRate: 10 }); // 1 token per 100ms
    const calls: number[] = [];

    // First request takes the only token
    const first = rl.execute(() => {
      calls.push(Date.now());
      return Promise.resolve('a');
    });
    await vi.advanceTimersByTimeAsync(0);
    await first;

    // Second request should wait ~100ms for a new token
    const second = rl.execute(() => {
      calls.push(Date.now());
      return Promise.resolve('b');
    });
    // Need to advance through the sleep; then run microtasks
    await vi.advanceTimersByTimeAsync(100);
    await second;

    expect(calls[1]! - calls[0]!).toBeGreaterThanOrEqual(99);
  });

  it('refills tokens based on elapsed time', async () => {
    const rl = rateLimit({ capacity: 10, refillRate: 1 }); // 1 per second
    expect(rl.availableTokens()).toBe(10);

    // Consume all 10
    const tasks = Array.from({ length: 10 }, () => rl.execute(() => Promise.resolve('x')));
    await vi.advanceTimersByTimeAsync(0);
    await Promise.all(tasks);
    expect(rl.availableTokens()).toBe(0);

    // Advance 3 seconds
    vi.advanceTimersByTime(3_000);
    expect(rl.availableTokens()).toBeCloseTo(3, 1);
  });

  it('rejects invalid options', () => {
    expect(() => rateLimit({ capacity: 0, refillRate: 1 })).toThrow(RangeError);
    expect(() => rateLimit({ capacity: 1, refillRate: 0 })).toThrow(RangeError);
    expect(() => rateLimit({ capacity: 1, refillRate: -1 })).toThrow(RangeError);
  });
});
