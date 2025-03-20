/**
 * Retry policy.
 *
 * Re-invokes the task on failure, with configurable backoff and a hook
 * for picking which errors deserve a retry. Throws `RetryExhaustedError`
 * once maxAttempts is reached; the underlying error is on `.cause`.
 *
 * If `shouldRetry` returns false, the *original* error is thrown (not
 * RetryExhaustedError) — that's how you signal "stop trying, this is
 * permanent" without losing the original error type.
 */

import type {
  AsyncTask,
  BackoffStrategy,
  JitterStrategy,
  OnGiveUp,
  OnRetry,
  Policy,
  ShouldRetry,
} from './types.js';
import { RetryExhaustedError } from './errors.js';
import {
  exponentialBackoff,
  noJitter,
  sleep,
} from './utils.js';

export interface RetryOptions {
  /** Total attempts including the first one. Must be >= 1. */
  maxAttempts: number;
  /** Delay strategy. Default: exponential, 100ms base, 30s cap. */
  backoff?: BackoffStrategy;
  /** Jitter applied to the computed delay. Default: none. */
  jitter?: JitterStrategy;
  /** Decides whether an error is worth retrying. Default: yes. */
  shouldRetry?: ShouldRetry;
  /** Fired after a failed attempt, before the sleep. */
  onRetry?: OnRetry;
  /** Fired once retries are exhausted (or `shouldRetry` said no). */
  onGiveUp?: OnGiveUp;
  /** Aborts the retry loop. If triggered mid-sleep, sleep rejects. */
  signal?: AbortSignal;
}

export function retry<T>(opts: RetryOptions): Policy<T> {
  const {
    maxAttempts,
    backoff: backoffFn = exponentialBackoff(100, 30_000),
    jitter: jitterFn = noJitter,
    shouldRetry = () => true,
    onRetry = () => {},
    onGiveUp = () => {},
    signal,
  } = opts;

  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new RangeError('maxAttempts must be a positive integer');
  }

  return {
    async execute(task: AsyncTask<T>): Promise<T> {
      let lastError: unknown;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (signal?.aborted) throw signal.reason;

        try {
          return await task();
        } catch (err) {
          lastError = err;
          const exhausted = attempt >= maxAttempts;
          const retryable = !exhausted && shouldRetry(err, attempt);

          if (!retryable) {
            onGiveUp({ attempt, maxAttempts, error: err, delay: 0 });
            // Distinguish: "we ran out of attempts" vs "you said no".
            // The former is wrapped; the latter is the raw error so
            // callers can still do `err instanceof HttpError` etc.
            if (exhausted) {
              throw new RetryExhaustedError(maxAttempts, err);
            }
            throw err;
          }

          const baseDelay = backoffFn(attempt);
          // jitter can technically return negative if the user does weird
          // things; clamp to 0 so we never busy-loop.
          const delay = Math.max(0, jitterFn(baseDelay));

          onRetry({ attempt, maxAttempts, error: err, delay });

          if (delay > 0) {
            await sleep(delay, signal);
          }
        }
      }

      // TS doesn't know the loop always returns or throws; this is unreachable.
      // (Kept for type soundness — should never execute.)
      throw new RetryExhaustedError(maxAttempts, lastError);
    },
  };
}
