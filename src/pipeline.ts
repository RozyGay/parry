/**
 * Policy composition.
 *
 * `pipeline(a, b, c)` produces a policy that applies a, then b, then c
 * around the wrapped task. The first policy in the list is the outermost
 * — it runs first and observes the result of all the inner ones.
 *
 * Example mental model:
 *
 *   const protected = pipeline(
 *     retry({ maxAttempts: 3 }),     // runs first, retries the rest
 *     circuitBreaker({ ... }),       // sees each attempt's outcome
 *     timeout({ ms: 5_000 }),        // innermost: caps each attempt
 *   )
 *
 *   await protected.execute(() => fetchData())
 *
 * Under the hood this builds: retry -> circuitBreaker -> timeout -> task.
 * On a failure, the innermost (timeout) rejects, the circuit breaker
 * records it, and retry decides whether to try again.
 */

import type { AsyncTask, Policy } from './types.js';

export function pipeline<T>(...policies: Policy<T>[]): Policy<T> {
  if (policies.length === 0) {
    throw new RangeError('pipeline requires at least one policy');
  }

  return {
    async execute(task: AsyncTask<T>): Promise<T> {
      // Reduce from the right so that the FIRST policy in the list
      // becomes the OUTERMOST wrapper. Think of it like Russian dolls:
      // each policy wraps the next, and the call chain executes
      // left-to-right through the list.
      let wrapped: AsyncTask<T> = task;
      for (let i = policies.length - 1; i >= 0; i--) {
        const policy = policies[i]!;
        const inner = wrapped;
        wrapped = () => policy.execute(inner);
      }
      return wrapped();
    },
  };
}

/** Convenience alias — some prefer this name. */
export const compose = pipeline;
