import { describe, expect, it } from 'vitest';
import { timeout, TimeoutError } from '../src/index.js';

describe('timeout', () => {
  it('resolves when the task finishes in time', async () => {
    const p = timeout({ ms: 1_000 });
    await expect(p.execute(() => Promise.resolve('ok'))).resolves.toBe('ok');
  });

  it('rejects with TimeoutError when the task takes too long', async () => {
    const p = timeout({ ms: 50 });
    const slow = new Promise((resolve) => setTimeout(resolve, 1_000));
    await expect(p.execute(() => slow)).rejects.toBeInstanceOf(TimeoutError);
  });

  it('does not reject with TimeoutError if the task rejects first', async () => {
    const p = timeout({ ms: 1_000 });
    await expect(
      p.execute(() => Promise.reject(new Error('task failed'))),
    ).rejects.toThrow('task failed');
  });

  it('includes operation name in error message', async () => {
    const p = timeout({ ms: 10, operation: 'fetchUser' });
    const slow = new Promise(() => {}); // never resolves
    await expect(p.execute(() => slow)).rejects.toThrow(/fetchUser/);
  });

  it('rejects when external signal aborts', async () => {
    const controller = new AbortController();
    const p = timeout({ ms: 10_000, signal: controller.signal });
    const slow = new Promise(() => {});
    const promise = p.execute(() => slow);

    controller.abort(new Error('cancelled'));
    await expect(promise).rejects.toThrow('cancelled');
  });

  it('rejects immediately if signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort(new Error('pre-aborted'));
    const p = timeout({ ms: 10_000, signal: controller.signal });
    await expect(p.execute(() => Promise.resolve('ok'))).rejects.toThrow('pre-aborted');
  });

  it('rejects invalid ms at construction', () => {
    expect(() => timeout({ ms: 0 })).toThrow(RangeError);
    expect(() => timeout({ ms: -1 })).toThrow(RangeError);
  });
});
