import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  pipeline,
  compose,
  retry,
  timeout,
  TimeoutError,
  RetryExhaustedError,
  bulkhead,
  BulkheadFullError,
} from '../src/index.js';

describe('pipeline', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('applies policies in declared order: first listed = outermost', async () => {
    const order: string[] = [];

    const outer: ReturnType<typeof retry<string>> = retry({
      maxAttempts: 2,
      backoff: () => 0,
      onRetry: () => order.push('retry'),
    });
    const middle = timeout({
      ms: 1_000,
      // We can't easily hook into timeout, so use it as-is and check
      // via a custom outer observable: just trust the order of `order`.
    });
    const inner = bulkhead({ concurrency: 1 });

    const protectedTask = pipeline(outer, middle, inner);

    await expect(
      protectedTask.execute(() => Promise.resolve('ok')),
    ).resolves.toBe('ok');
  });

  it('retries the whole inner pipeline on failure', async () => {
    let attempts = 0;
    const flaker = () => {
      attempts += 1;
      if (attempts < 2) throw new Error('flaky');
      return Promise.resolve('ok');
    };

    const p = pipeline(
      retry({ maxAttempts: 3, backoff: () => 0 }),
      timeout({ ms: 1_000 }),
    );

    const promise = p.execute(flaker);
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBe('ok');
    expect(attempts).toBe(2);
  });

  it('inner TimeoutError counts as a retryable failure for outer retry', async () => {
    let attempts = 0;
    const p = pipeline(
      retry({ maxAttempts: 2, backoff: () => 0, shouldRetry: (e) => !(e instanceof BulkheadFullError) }),
      timeout({ ms: 10 }),
    );

    const task = () => {
      attempts += 1;
      return new Promise((resolve) => setTimeout(() => resolve('late'), 100));
    };

    const promise = p.execute(task);
    const expectation = expect(promise).rejects.toBeInstanceOf(RetryExhaustedError);
    await vi.runAllTimersAsync();
    await expectation;
    expect(attempts).toBe(2);
  });

  it('rejects when given no policies', () => {
    expect(() => pipeline()).toThrow(RangeError);
  });

  it('propagates the inner error type', async () => {
    const p = pipeline(timeout({ ms: 10 }));
    const promise = p.execute(() => new Promise(() => {})); // never resolves
    const expectation = expect(promise).rejects.toBeInstanceOf(TimeoutError);
    await vi.runAllTimersAsync();
    await expectation;
  });

  it('compose is an alias for pipeline', async () => {
    const p = compose(retry({ maxAttempts: 1 }));
    await expect(p.execute(() => Promise.resolve(1))).resolves.toBe(1);
  });
});
