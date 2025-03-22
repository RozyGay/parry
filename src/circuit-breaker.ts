/**
 * Circuit breaker.
 *
 * Tracks the failure rate of a wrapped task over a rolling time window.
 * - Closed: requests pass through; if the failure rate exceeds the
 *   threshold over a sufficient volume, the circuit opens.
 * - Open: requests fail fast with `CircuitOpenError` for `resetTimeout` ms.
 * - Half-open: after the reset window, a single trial request is allowed
 *   through. Success closes the circuit, failure re-opens it.
 *
 * This is a deliberately simple implementation. It uses an array for the
 * rolling window — fine for the volumes you'd plausibly route through a
 * single circuit (low thousands/sec at most). For higher volumes, swap
 * the window for a fixed-size circular buffer; the contract is the same.
 */

import type { CircuitSnapshot, CircuitState, Policy } from './types.js';
import { CircuitOpenError } from './errors.js';

export interface CircuitBreakerOptions {
  /** Identifier used in errors and snapshots. Default: 'circuit'. */
  name?: string;
  /** Failure rate in [0, 1] that trips the circuit. Default 0.5. */
  failureThreshold?: number;
  /** Min requests in the window before the breaker can trip. Default 10. */
  volumeThreshold?: number;
  /** Rolling window in ms. Default 10_000. */
  rollingCountTimeout?: number;
  /** How long to stay open before allowing a half-open trial. Default 30_000. */
  resetTimeout?: number;
  /** Hook fired on every state change. */
  onStateChange?: (next: CircuitState, prev: CircuitState) => void;
  /** Hook fired on every request outcome. Useful for metrics. */
  onRequest?: (info: { success: boolean; durationMs: number; state: CircuitState }) => void;
}

interface RequestRecord {
  ok: boolean;
  ts: number;
}

class RollingWindow {
  private records: RequestRecord[] = [];

  constructor(private readonly windowMs: number) {}

  record(ok: boolean, now = Date.now()): void {
    this.records.push({ ok, ts: now });
    this.evict(now);
  }

  private evict(now: number): void {
    const cutoff = now - this.windowMs;
    // Records are appended in chronological order, so we can find the
    // first "live" record by linear scan from the head. For typical
    // window sizes (≤ a few hundred records) this is faster than a
    // binary search due to constant overhead.
    let i = 0;
    while (i < this.records.length && this.records[i]!.ts < cutoff) i++;
    if (i > 0) this.records.splice(0, i);
  }

  stats(now = Date.now()): { total: number; failures: number; rate: number } {
    this.evict(now);
    const total = this.records.length;
    let failures = 0;
    for (const r of this.records) if (!r.ok) failures++;
    return { total, failures, rate: total === 0 ? 0 : failures / total };
  }

  reset(): void {
    this.records.length = 0;
  }
}

export interface CircuitBreakerPolicy<T> extends Policy<T> {
  /** Returns a snapshot of the current state. Cheap; safe to call from /health. */
  snapshot(): CircuitSnapshot;
}

export function circuitBreaker<T>(
  opts: CircuitBreakerOptions = {},
): CircuitBreakerPolicy<T> {
  const {
    name = 'circuit',
    failureThreshold = 0.5,
    volumeThreshold = 10,
    rollingCountTimeout = 10_000,
    resetTimeout = 30_000,
    onStateChange = () => {},
    onRequest = () => {},
  } = opts;

  if (failureThreshold < 0 || failureThreshold > 1) {
    throw new RangeError('failureThreshold must be in [0, 1]');
  }
  if (volumeThreshold < 1) {
    throw new RangeError('volumeThreshold must be >= 1');
  }
  if (rollingCountTimeout <= 0) {
    throw new RangeError('rollingCountTimeout must be > 0');
  }
  if (resetTimeout <= 0) {
    throw new RangeError('resetTimeout must be > 0');
  }

  let state: CircuitState = 'closed';
  let openedAt = 0;
  let trialInProgress = false;
  const window = new RollingWindow(rollingCountTimeout);

  const setState = (next: CircuitState): void => {
    if (state === next) return;
    const prev = state;
    state = next;
    if (next === 'open') {
      openedAt = Date.now();
      // Reset the window so the next closed period starts fresh — we
      // don't want stale failures from the previous bad run to delay
      // recovery.
      window.reset();
    } else if (next === 'closed') {
      window.reset();
    }
    onStateChange(next, prev);
  };

  const policy: CircuitBreakerPolicy<T> = {
    async execute(task) {
      // If we've been open long enough, transition to half-open.
      // We check this on every request so we don't need a timer.
      if (state === 'open' && Date.now() - openedAt >= resetTimeout) {
        setState('half-open');
      }

      if (state === 'open') {
        const remaining = Math.max(0, resetTimeout - (Date.now() - openedAt));
        throw new CircuitOpenError(name, openedAt, Date.now() + remaining);
      }

      // In half-open, only one trial request is allowed through at a time.
      // The check + claim is synchronous, so concurrent requests can't
      // both pass through even though the actual work is async.
      // We track whether *we* claimed the trial with a local flag so the
      // finally block can release it even if a state transition moved us
      // out of 'half-open' (success → closed, failure → open).
      let claimedHalfOpenTrial = false;
      if (state === 'half-open') {
        if (trialInProgress) {
          throw new CircuitOpenError(name, openedAt, Date.now() + resetTimeout);
        }
        trialInProgress = true;
        claimedHalfOpenTrial = true;
      }

      const startedAt = Date.now();
      try {
        const result = await task();
        window.record(true, startedAt);
        onRequest({ success: true, durationMs: Date.now() - startedAt, state });

        if (state === 'half-open') {
          // Trial succeeded — close the circuit. No need to wait for more
          // data, the trial is the canonical signal.
          setState('closed');
        }
        return result;
      } catch (err) {
        window.record(false, startedAt);
        onRequest({ success: false, durationMs: Date.now() - startedAt, state });

        if (state === 'half-open') {
          setState('open');
        } else if (state === 'closed') {
          // Only evaluate the threshold if we have enough volume to make
          // a statistically meaningful call. A 100% failure rate on 2
          // requests is noise.
          const stats = window.stats();
          if (stats.total >= volumeThreshold && stats.rate >= failureThreshold) {
            setState('open');
          }
        }
        throw err;
      } finally {
        if (claimedHalfOpenTrial) {
          trialInProgress = false;
        }
      }
    },

    snapshot(): CircuitSnapshot {
      const stats = window.stats();
      return {
        name,
        state,
        failures: stats.failures,
        successes: stats.total - stats.failures,
        totalRequests: stats.total,
        openedAt: state === 'open' ? openedAt : undefined,
        nextRetryAt: state === 'open' ? openedAt + resetTimeout : undefined,
      };
    },
  };

  return policy;
}
