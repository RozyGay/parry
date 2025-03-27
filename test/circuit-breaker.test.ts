import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { circuitBreaker, CircuitOpenError } from '../src/index.js';

describe('circuitBreaker', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-01-01T00:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('passes through in closed state', async () => {
    const breaker = circuitBreaker({ name: 'test' });
    const task = vi.fn().mockResolvedValue('ok');
    await expect(breaker.execute(task)).resolves.toBe('ok');
    expect(task).toHaveBeenCalledTimes(1);
  });

  it('opens after failure threshold is exceeded', async () => {
    const onStateChange = vi.fn();
    const breaker = circuitBreaker({
      name: 'test',
      failureThreshold: 0.5,
      volumeThreshold: 4,
      rollingCountTimeout: 10_000,
      onStateChange,
    });

    // 3 failures out of 4 requests = 75% > 50% threshold
    for (let i = 0; i < 3; i++) {
      await expect(breaker.execute(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    }
    // Still closed — 3 of 3 = 100% but volume (3) < threshold (4)
    expect(breaker.snapshot().state).toBe('closed');

    await expect(breaker.execute(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    // Now 4 of 4 = 100% > 50% AND volume 4 >= 4, so we open
    expect(breaker.snapshot().state).toBe('open');
    expect(onStateChange).toHaveBeenCalledWith('open', 'closed');
  });

  it('rejects in open state with CircuitOpenError', async () => {
    const breaker = circuitBreaker({
      name: 'payments',
      failureThreshold: 0.5,
      volumeThreshold: 2,
    });

    // Trip the breaker
    await expect(breaker.execute(() => Promise.reject(new Error('a')))).rejects.toThrow();
    await expect(breaker.execute(() => Promise.reject(new Error('b')))).rejects.toThrow();

    const task = vi.fn();
    await expect(breaker.execute(task)).rejects.toBeInstanceOf(CircuitOpenError);
    expect(task).not.toHaveBeenCalled();
  });

  it('transitions to half-open after resetTimeout and closes on success', async () => {
    const onStateChange = vi.fn();
    const breaker = circuitBreaker({
      name: 'test',
      failureThreshold: 0.5,
      volumeThreshold: 2,
      resetTimeout: 5_000,
      onStateChange,
    });

    // Trip
    await expect(breaker.execute(() => Promise.reject(new Error('a')))).rejects.toThrow();
    await expect(breaker.execute(() => Promise.reject(new Error('b')))).rejects.toThrow();
    expect(breaker.snapshot().state).toBe('open');

    // Advance past resetTimeout
    vi.advanceTimersByTime(5_001);

    // First trial request: succeeds → closes
    await expect(breaker.execute(() => Promise.resolve('recovered'))).resolves.toBe('recovered');
    expect(breaker.snapshot().state).toBe('closed');

    const states = onStateChange.mock.calls.map((c) => c[0]);
    expect(states).toEqual(['open', 'half-open', 'closed']);
  });

  it('reopens on failed half-open trial', async () => {
    const onStateChange = vi.fn();
    const breaker = circuitBreaker({
      name: 'test',
      failureThreshold: 0.5,
      volumeThreshold: 2,
      resetTimeout: 5_000,
      onStateChange,
    });

    await expect(breaker.execute(() => Promise.reject(new Error('a')))).rejects.toThrow();
    await expect(breaker.execute(() => Promise.reject(new Error('b')))).rejects.toThrow();

    vi.advanceTimersByTime(5_001);

    // Trial fails → reopens
    await expect(breaker.execute(() => Promise.reject(new Error('still down')))).rejects.toThrow();
    expect(breaker.snapshot().state).toBe('open');

    const states = onStateChange.mock.calls.map((c) => c[0]);
    expect(states).toEqual(['open', 'half-open', 'open']);
  });

  it('rejects concurrent requests during half-open trial', async () => {
    const breaker = circuitBreaker({
      name: 'test',
      failureThreshold: 0.5,
      volumeThreshold: 2,
      resetTimeout: 1_000,
    });

    await expect(breaker.execute(() => Promise.reject(new Error('a')))).rejects.toThrow();
    await expect(breaker.execute(() => Promise.reject(new Error('b')))).rejects.toThrow();

    vi.advanceTimersByTime(1_001);

    // Start a trial that doesn't resolve immediately.
    let resolveTrial: (v: string) => void = () => {};
    const trial = breaker.execute(() => new Promise<string>((r) => (resolveTrial = r)));

    // While trial is in flight, other requests should be rejected.
    const concurrent = breaker.execute(() => Promise.resolve('nope'));
    await expect(concurrent).rejects.toBeInstanceOf(CircuitOpenError);

    // Let the trial succeed and finish
    resolveTrial('ok');
    await expect(trial).resolves.toBe('ok');
    expect(breaker.snapshot().state).toBe('closed');
  });

  it('does not trip below volume threshold', async () => {
    const breaker = circuitBreaker({
      failureThreshold: 0.5,
      volumeThreshold: 10,
    });

    // 100% failure rate but only 3 requests
    for (let i = 0; i < 3; i++) {
      await expect(breaker.execute(() => Promise.reject(new Error('x')))).rejects.toThrow();
    }
    expect(breaker.snapshot().state).toBe('closed');
  });

  it('excludes old records from the rolling window', async () => {
    const breaker = circuitBreaker({
      failureThreshold: 0.5,
      volumeThreshold: 10, // high so we don't open from 3 failures alone
      rollingCountTimeout: 1_000,
    });

    // Old failures
    for (let i = 0; i < 3; i++) {
      await expect(breaker.execute(() => Promise.reject(new Error('x')))).rejects.toThrow();
    }
    expect(breaker.snapshot().state).toBe('closed');

    // Advance past the window
    vi.advanceTimersByTime(1_001);

    // New successes — old failures are now outside the window
    await expect(breaker.execute(() => Promise.resolve('ok'))).resolves.toBe('ok');
    expect(breaker.snapshot().totalRequests).toBe(1);
  });

  it('snapshot reflects correct counts and state', async () => {
    const breaker = circuitBreaker({ name: 'svc', volumeThreshold: 10 });

    await breaker.execute(() => Promise.resolve('a'));
    try {
      await breaker.execute(() => Promise.reject(new Error('b')));
    } catch {
      // expected
    }
    await breaker.execute(() => Promise.resolve('c'));

    const snap = breaker.snapshot();
    expect(snap).toMatchObject({
      name: 'svc',
      state: 'closed',
      successes: 2,
      failures: 1,
      totalRequests: 3,
    });
  });

  it('rejects invalid options', () => {
    expect(() => circuitBreaker({ failureThreshold: -0.1 })).toThrow(RangeError);
    expect(() => circuitBreaker({ failureThreshold: 1.1 })).toThrow(RangeError);
    expect(() => circuitBreaker({ volumeThreshold: 0 })).toThrow(RangeError);
    expect(() => circuitBreaker({ rollingCountTimeout: 0 })).toThrow(RangeError);
    expect(() => circuitBreaker({ resetTimeout: 0 })).toThrow(RangeError);
  });

  it('fires onRequest with duration', async () => {
    const onRequest = vi.fn();
    const breaker = circuitBreaker({ onRequest });

    vi.advanceTimersByTime(42);
    await breaker.execute(() => Promise.resolve('ok'));
    expect(onRequest).toHaveBeenCalledWith({
      success: true,
      durationMs: 0, // no real time elapsed under fake timers
      state: 'closed',
    });
  });
});
