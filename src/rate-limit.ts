/**
 * Rate limiter (token bucket).
 *
 * The bucket holds up to `capacity` tokens. Tokens accrue at `refillRate`
 * per second. Each acquire() consumes one token. If the bucket is empty,
 * acquire() waits until a token is available.
 *
 * This is a "smooth" rate limiter — it doesn't cut traffic in fixed
 * windows (which can allow 2x burst at window boundaries). The
 * trade-off: if you need to *reject* excess traffic rather than delay
 * it, wrap this with a short `timeout` and consider the request
 * dropped on TimeoutError.
 */

import type { AsyncTask, Policy } from './types.js';
import { sleep } from './utils.js';

export interface RateLimitOptions {
  /** Maximum tokens the bucket can hold. */
  capacity: number;
  /** Tokens added per second. */
  refillRate: number;
}

export interface RateLimitPolicy<T> extends Policy<T> {
  /** Returns the current token count, after refill. For metrics. */
  availableTokens(): number;
}

export function rateLimit<T>(opts: RateLimitOptions): RateLimitPolicy<T> {
  const { capacity, refillRate } = opts;
  if (!Number.isFinite(capacity) || capacity <= 0) {
    throw new RangeError('capacity must be > 0');
  }
  if (!Number.isFinite(refillRate) || refillRate <= 0) {
    throw new RangeError('refillRate must be > 0');
  }

  let tokens = capacity;
  let lastRefill = Date.now();

  const refill = (): void => {
    const now = Date.now();
    const elapsedSec = (now - lastRefill) / 1000;
    if (elapsedSec <= 0) return;
    tokens = Math.min(capacity, tokens + elapsedSec * refillRate);
    lastRefill = now;
  };

  const policy: RateLimitPolicy<T> = {
    async execute(task: AsyncTask<T>): Promise<T> {
      // Lazy acquire: wait until we can take a token. The loop handles
      // the case where sleep() returns after multiple tokens have accrued
      // and we want to take just one.
      // (Note: if you want strict fairness under high load, the busy-loop
      // pattern below is fine because sleep yields the event loop.)
      while (true) {
        refill();
        if (tokens >= 1) {
          tokens -= 1;
          return task();
        }
        const needed = 1 - tokens;
        const waitMs = Math.max(1, Math.ceil((needed / refillRate) * 1000));
        await sleep(waitMs);
      }
    },

    availableTokens(): number {
      refill();
      return tokens;
    },
  };

  return policy;
}
