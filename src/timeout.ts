/**
 * Timeout policy.
 *
 * Rejects the wrapped task if it doesn't settle within `ms`. The
 * underlying task is *not* cancelled — it keeps running, its result is
 * just discarded. If you need cooperative cancellation, pass an
 * AbortSignal through to the underlying call (e.g. `fetch(signal)`).
 *
 * Composing with retry: put timeout *inside* retry so the retry loop
 * can react to TimeoutError via its `shouldRetry` predicate.
 */

import type { AsyncTask, Policy } from './types.js';
import { TimeoutError } from './errors.js';

export interface TimeoutOptions {
  /** Maximum time to wait, in ms. Must be > 0. */
  ms: number;
  /** Optional name for the error message. */
  operation?: string;
  /** External signal — combined with the timeout, whichever fires first wins. */
  signal?: AbortSignal;
}

export function timeout<T>(opts: TimeoutOptions): Policy<T> {
  const { ms, operation, signal } = opts;
  if (!Number.isFinite(ms) || ms <= 0) {
    throw new RangeError('timeout ms must be > 0');
  }

  return {
    execute(task: AsyncTask<T>): Promise<T> {
      if (signal?.aborted) return Promise.reject(signal.reason);

      return new Promise<T>((resolve, reject) => {
        let settled = false;

        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          reject(new TimeoutError(ms, operation));
        }, ms);

        const onAbort = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(signal?.reason);
        };
        signal?.addEventListener('abort', onAbort, { once: true });

        task().then(
          (value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            resolve(value);
          },
          (err) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            reject(err);
          },
        );
      });
    },
  };
}
