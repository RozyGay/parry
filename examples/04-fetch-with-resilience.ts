/**
 * 04 — Real HTTP fetch with a resilience pipeline.
 *
 * Wraps Node's built-in fetch (Node 18+) with the works: timeout on
 * each attempt, retry on 5xx and network errors, circuit breaker
 * across attempts, and a token-bucket rate limit to be polite.
 *
 * Note: the rate limiter waits for tokens rather than rejecting —
 * pair it with timeout to bound the wait, or compose with a
 * bulkhead if you want to fail fast on overload.
 *
 * Run with:  npx tsx examples/04-fetch-with-resilience.ts <url>
 */

import {
  pipeline,
  retry,
  circuitBreaker,
  timeout,
  rateLimit,
  exponentialBackoff,
  fullJitter,
} from '../src/index.js';

const url = process.argv[2] ?? 'https://httpbin.org/get';

const limiter = rateLimit({ capacity: 5, refillRate: 2 }); // burst 5, then ~1 req / 500ms

const protectedFetch = pipeline(
  retry({
    maxAttempts: 4,
    backoff: exponentialBackoff(250, 5_000),
    jitter: fullJitter,
    shouldRetry: (err) => {
      // Network errors: yes. HTTP 5xx: yes. 4xx: no (your fault).
      if (err && typeof err === 'object' && 'status' in err) {
        const status = (err as { status: number }).status;
        return status >= 500;
      }
      return true;
    },
    onRetry: (ctx) => {
      console.log(`[retry] attempt ${ctx.attempt} failed, waiting ${ctx.delay}ms`);
    },
  }),
  circuitBreaker({
    name: 'httpbin',
    failureThreshold: 0.5,
    volumeThreshold: 5,
    resetTimeout: 10_000,
  }),
  timeout({ ms: 3_000, operation: 'fetch' }),
  limiter,
);

async function fetchJson(target: string): Promise<unknown> {
  const res = await fetch(target);
  if (!res.ok) {
    // Throw an error with a .status so retry's shouldRetry can read it.
    const err = new Error(`HTTP ${res.status}`) as Error & { status: number };
    err.status = res.status;
    throw err;
  }
  return res.json();
}

console.log(`fetching ${url}...`);
const data = await protectedFetch.execute(() => fetchJson(url));
console.log('response:', data);
console.log('circuit snapshot:', circuitBreaker.name);
