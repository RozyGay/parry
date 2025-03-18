/**
 * Internal helpers shared between policies.
 * Not exported from the package index — keep the public surface tight.
 */

import type { JitterStrategy, BackoffStrategy } from './types.js';

/** Wait for `ms` milliseconds. Resolves early if `signal` aborts. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const id = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(id);
      reject(signal?.reason);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Default "exponential with cap" backoff.
 * Attempt 1: base * 1, Attempt 2: base * 2, Attempt 3: base * 4, ...
 * Capped at `cap` ms.
 */
export function exponentialBackoff(base: number, cap: number): BackoffStrategy {
  if (base <= 0) throw new RangeError('exponential backoff base must be > 0');
  if (cap < base) throw new RangeError('exponential backoff cap must be >= base');
  return (attempt) => {
    // attempt is 1-indexed; 2^(attempt-1) gives the multiplier
    const mul = 2 ** Math.max(0, attempt - 1);
    return Math.min(cap, base * mul);
  };
}

/** Linear backoff: base * attempt. Cheap, predictable. */
export function linearBackoff(base: number): BackoffStrategy {
  if (base <= 0) throw new RangeError('linear backoff base must be > 0');
  return (attempt) => base * attempt;
}

/** Constant backoff: same delay every time. */
export function constantBackoff(delay: number): BackoffStrategy {
  if (delay < 0) throw new RangeError('constant backoff delay must be >= 0');
  return () => delay;
}

/** Jitter: returns the input unchanged. */
export const noJitter: JitterStrategy = (d) => d;

/**
 * "Full" jitter: random in [0, base]. Spreads retries aggressively.
 * Recommended by AWS Architecture Blog for high-contention scenarios.
 */
export const fullJitter: JitterStrategy = (base) => Math.random() * base;

/**
 * "Equal" jitter: random in [base/2, base]. Halves the variance.
 * Good middle ground between no-jitter (thundering herd risk) and full-jitter.
 */
export const equalJitter: JitterStrategy = (base) => {
  const half = base / 2;
  return half + Math.random() * half;
};
