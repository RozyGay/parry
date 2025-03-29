/**
 * 01 — Basic retry.
 *
 * The simplest use case: re-invoke a flaky function up to N times
 * with exponential backoff and jitter. Good for the "third-party API
 * that 503s sometimes" problem.
 *
 * Run with:  npx tsx examples/01-basic-retry.ts
 */

import { retry, exponentialBackoff, equalJitter, RetryExhaustedError } from '../src/index.js';

let attempts = 0;

const flakyCall = async (): Promise<string> => {
  attempts += 1;
  if (attempts < 3) {
    throw new Error(`transient error on attempt ${attempts}`);
  }
  return 'ok!';
};

const policy = retry<string>({
  maxAttempts: 5,
  backoff: exponentialBackoff(100, 5_000),
  jitter: equalJitter,
  onRetry: (ctx) => {
    console.log(
      `attempt ${ctx.attempt} failed, retrying in ${ctx.delay}ms ` +
        `(${ctx.error instanceof Error ? ctx.error.message : ctx.error})`,
    );
  },
});

try {
  const result = await policy.execute(flakyCall);
  console.log('final result:', result, `(took ${attempts} attempts)`);
} catch (err) {
  if (err instanceof RetryExhaustedError) {
    console.error(`gave up after ${err.attempts} attempts:`, err.lastError);
  } else {
    throw err;
  }
}
