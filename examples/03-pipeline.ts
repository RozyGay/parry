/**
 * 03 — Composing policies in a pipeline.
 *
 * The classic resilience stack: timeout on each attempt, circuit
 * breaker tracks upstream health, retry handles transient blips.
 *
 * The order matters: first listed = outermost = runs first.
 *   pipeline(retry, circuitBreaker, timeout)
 *   -> retry retries the whole (circuit breaker + timeout + call) subtree
 *   -> circuit breaker sees each attempt's outcome
 *   -> timeout caps each individual attempt
 *
 * Run with:  npx tsx examples/03-pipeline.ts
 */

import {
  pipeline,
  retry,
  circuitBreaker,
  timeout,
  TimeoutError,
  CircuitOpenError,
  RetryExhaustedError,
  exponentialBackoff,
  equalJitter,
} from '../src/index.js';

const protectedCall = pipeline(
  retry({
    maxAttempts: 4,
    backoff: exponentialBackoff(200, 5_000),
    jitter: equalJitter,
    // Don't retry if the circuit is open — there's no point sleeping
    // through the reset window when we could be doing other work.
    shouldRetry: (err) => !(err instanceof CircuitOpenError),
    onRetry: (ctx) => {
      console.log(`retrying (attempt ${ctx.attempt} failed, wait ${ctx.delay}ms)`);
    },
  }),
  circuitBreaker({
    name: 'upstream',
    failureThreshold: 0.5,
    volumeThreshold: 4,
    resetTimeout: 3_000,
  }),
  timeout({ ms: 500, operation: 'upstream.call' }),
);

let n = 0;
async function call() {
  n += 1;
  // Flake for the first 3 attempts, then recover.
  if (n <= 3) {
    throw new Error('flaky');
  }
  return 'result-' + n;
}

try {
  const result = await protectedCall.execute(call);
  console.log('result:', result);
} catch (err) {
  if (err instanceof RetryExhaustedError) {
    console.error('exhausted retries:', err.lastError);
  } else if (err instanceof CircuitOpenError) {
    console.error('circuit open:', err.message);
  } else if (err instanceof TimeoutError) {
    console.error('timed out:', err.message);
  } else {
    throw err;
  }
}
