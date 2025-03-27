import { describe, expect, it, vi } from 'vitest';
import { bulkhead, BulkheadFullError } from '../src/index.js';

describe('bulkhead', () => {
  it('runs up to `concurrency` tasks in parallel', async () => {
    const bh = bulkhead({ concurrency: 2, queueSize: 2 });
    let active = 0;
    let maxActive = 0;
    const tasks = Array.from({ length: 4 }, () =>
      bh.execute(async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 10));
        active -= 1;
      }),
    );
    await Promise.all(tasks);
    expect(maxActive).toBe(2);
  });

  it('queues tasks beyond the concurrency limit', async () => {
    const bh = bulkhead({ concurrency: 1, queueSize: 5 });
    const order: number[] = [];
    const tasks = [1, 2, 3].map((n) =>
      bh.execute(async () => {
        order.push(n);
        await new Promise((r) => setTimeout(r, 5));
      }),
    );
    await Promise.all(tasks);
    // Tasks started in order, so 1, 2, 3 (with 2 and 3 queued).
    expect(order).toEqual([1, 2, 3]);
  });

  it('rejects with BulkheadFullError when queue is full', async () => {
    const bh = bulkhead({ concurrency: 1, queueSize: 1 });

    // Two outer promises; their resolve functions are assigned eagerly
    // so we can clean up from outside the bulkhead.
    let firstResolve!: () => void;
    const firstPromise = new Promise<void>((r) => {
      firstResolve = r;
    });
    let secondResolve!: () => void;
    const secondPromise = new Promise<void>((r) => {
      secondResolve = r;
    });

    // The first occupies the only slot; the second sits in the queue.
    const first = bh.execute(() => firstPromise);
    const second = bh.execute(() => secondPromise);

    // Third call should be rejected immediately.
    let caught: unknown = null;
    try {
      await bh.execute(() => Promise.resolve('x'));
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(BulkheadFullError);

    // Cleanup: resolve the outstanding tasks so the test doesn't leak.
    firstResolve();
    secondResolve();
    await first;
    await second;
  });

  it('releases the slot on task failure', async () => {
    const bh = bulkhead({ concurrency: 1 });
    await expect(
      bh.execute(() => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom');

    // Slot should be free now — the next task runs immediately
    const task = vi.fn().mockResolvedValue('ok');
    await expect(bh.execute(task)).resolves.toBe('ok');
  });

  it('rejects invalid options', () => {
    expect(() => bulkhead({ concurrency: 0 })).toThrow(RangeError);
    expect(() => bulkhead({ concurrency: -1 })).toThrow(RangeError);
    expect(() => bulkhead({ concurrency: 1, queueSize: -1 })).toThrow(RangeError);
  });
});
