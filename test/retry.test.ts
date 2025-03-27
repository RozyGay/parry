import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { retry, RetryExhaustedError, exponentialBackoff, equalJitter } from '../src/index.js';

describe('retry', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the task result on first success', async () => {
    const task = vi.fn().mockResolvedValue('ok');
    const p = retry<string>({ maxAttempts: 3 });

    const promise = p.execute(task);
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBe('ok');
    expect(task).toHaveBeenCalledTimes(1);
  });

  it('retries until success', async () => {
    const task = vi
      .fn()
      .mockRejectedValueOnce(new Error('boom 1'))
      .mockRejectedValueOnce(new Error('boom 2'))
      .mockResolvedValue('ok');

    const p = retry<string>({ maxAttempts: 5, backoff: exponentialBackoff(10, 100) });
    const promise = p.execute(task);
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBe('ok');
    expect(task).toHaveBeenCalledTimes(3);
  });

  it('throws RetryExhaustedError after maxAttempts', async () => {
    const task = vi.fn().mockRejectedValue(new Error('nope'));
    const p = retry<string>({ maxAttempts: 3, backoff: exponentialBackoff(1, 10) });

    const promise = p.execute(task);
    // Attach the catch handler BEFORE running timers so the unhandled
    // rejection check doesn't fire.
    const expectation = expect(promise).rejects.toThrowError(RetryExhaustedError);
    await vi.runAllTimersAsync();
    await expectation;
    expect(task).toHaveBeenCalledTimes(3);
  });

  it('exposes the last error on RetryExhaustedError', async () => {
    const lastErr = new Error('final');
    const task = vi.fn().mockRejectedValue(lastErr);
    const p = retry<string>({ maxAttempts: 2, backoff: exponentialBackoff(1, 10) });

    const promise = p.execute(task);
    const expectation = expect(promise).rejects.toMatchObject({
      attempts: 2,
      lastError: lastErr,
    });
    await vi.runAllTimersAsync();
    await expectation;
  });

  it('throws the original error when shouldRetry says no', async () => {
    const task = vi.fn().mockRejectedValue(new Error('permanent'));
    const shouldRetry = vi.fn().mockReturnValue(false);
    const p = retry<string>({ maxAttempts: 5, shouldRetry });

    await expect(p.execute(task)).rejects.toThrow('permanent');
    expect(task).toHaveBeenCalledTimes(1);
    expect(shouldRetry).toHaveBeenCalledWith(expect.any(Error), 1);
  });

  it('fires onRetry before sleeping, with computed delay', async () => {
    const task = vi
      .fn()
      .mockRejectedValueOnce(new Error('a'))
      .mockResolvedValueOnce('done');
    const onRetry = vi.fn();
    const p = retry<string>({
      maxAttempts: 2,
      backoff: () => 500,
      onRetry,
    });

    const promise = p.execute(task);
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBe('done');

    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledWith({
      attempt: 1,
      maxAttempts: 2,
      error: expect.any(Error),
      delay: 500,
    });
  });

  it('fires onGiveUp when retries are exhausted', async () => {
    const task = vi.fn().mockRejectedValue(new Error('nope'));
    const onGiveUp = vi.fn();
    const p = retry<string>({
      maxAttempts: 2,
      backoff: () => 0,
      onGiveUp,
    });

    const promise = p.execute(task).catch(() => {});
    await vi.runAllTimersAsync();
    await promise;

    expect(onGiveUp).toHaveBeenCalledTimes(1);
    expect(onGiveUp).toHaveBeenCalledWith({
      attempt: 2,
      maxAttempts: 2,
      error: expect.any(Error),
      delay: 0,
    });
  });

  it('fires onGiveUp when shouldRetry says no', async () => {
    const task = vi.fn().mockRejectedValue(new Error('nope'));
    const onGiveUp = vi.fn();
    const p = retry<string>({
      maxAttempts: 5,
      shouldRetry: () => false,
      onGiveUp,
    });

    await expect(p.execute(task)).rejects.toThrow('nope');
    expect(onGiveUp).toHaveBeenCalledTimes(1);
  });

  it('applies jitter to the base delay', async () => {
    // With equal jitter, delay is in [base/2, base]. Spy on the result.
    const onRetry = vi.fn();
    const task = vi
      .fn()
      .mockRejectedValueOnce(new Error('a'))
      .mockResolvedValueOnce('ok');
    const p = retry<string>({
      maxAttempts: 2,
      backoff: () => 100,
      jitter: equalJitter,
      onRetry,
    });

    const promise = p.execute(task);
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBe('ok');

    const { delay } = onRetry.mock.calls[0]![0];
    expect(delay).toBeGreaterThanOrEqual(50);
    expect(delay).toBeLessThanOrEqual(100);
  });

  it('rejects maxAttempts < 1 at construction time', () => {
    expect(() => retry({ maxAttempts: 0 })).toThrow(RangeError);
    expect(() => retry({ maxAttempts: -1 })).toThrow(RangeError);
    expect(() => retry({ maxAttempts: 1.5 })).toThrow(RangeError);
  });

  it('aborts in-flight sleep on signal', async () => {
    const controller = new AbortController();
    const task = vi.fn().mockRejectedValue(new Error('a'));
    const p = retry<string>({
      maxAttempts: 5,
      backoff: () => 10_000,
      signal: controller.signal,
    });

    const promise = p.execute(task).catch((e) => e);
    await vi.advanceTimersByTimeAsync(100);
    controller.abort(new Error('cancelled'));
    const err = await promise;
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe('cancelled');
  });
});
