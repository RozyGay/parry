/**
 * Bulkhead (concurrency limiter).
 *
 * Caps the number of tasks executing simultaneously. Optional queue
 * buffers up to `queueSize` tasks beyond the concurrency limit. When
 * the queue is full, the policy rejects with `BulkheadFullError`.
 *
 * Naming note: in microservices literature this is also called a
 * "semaphore" or "isolation pool". I went with bulkhead because it's
 * the most evocative — like the watertight compartments in a ship.
 */

import type { AsyncTask, Policy } from './types.js';
import { BulkheadFullError } from './errors.js';

export interface BulkheadOptions {
  /** Max concurrent executions. */
  concurrency: number;
  /** Max queued tasks beyond the concurrency limit. Default 0. */
  queueSize?: number;
  /** Name used in error messages. */
  name?: string;
}

interface WaitingTask {
  resolve: () => void;
  reject: (err: unknown) => void;
}

export function bulkhead<T>(opts: BulkheadOptions): Policy<T> {
  const { concurrency, queueSize = 0, name = 'bulkhead' } = opts;

  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new RangeError('concurrency must be a positive integer');
  }
  if (!Number.isInteger(queueSize) || queueSize < 0) {
    throw new RangeError('queueSize must be a non-negative integer');
  }

  let active = 0;
  const queue: WaitingTask[] = [];

  const acquire = (): Promise<void> => {
    if (active < concurrency) {
      active += 1;
      return Promise.resolve();
    }
    if (queue.length < queueSize) {
      return new Promise<void>((resolve, reject) => {
        queue.push({ resolve, reject });
      });
    }
    return Promise.reject(new BulkheadFullError(name));
  };

  const release = (): void => {
    // Hand off to the next waiter if there is one. The slot stays
    // occupied in that case (active count doesn't change), but the
    // waiter's promise resolves and they run their task.
    const next = queue.shift();
    if (next) {
      next.resolve();
    } else {
      active -= 1;
    }
  };

  return {
    async execute(task: AsyncTask<T>): Promise<T> {
      await acquire();
      try {
        return await task();
      } finally {
        release();
      }
    },
  };
}
