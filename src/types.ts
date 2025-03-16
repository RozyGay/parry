/**
 * Shared types for the policies.
 *
 * Kept in one file so the public surface is easy to scan; if you're
 * adding a new policy, you usually only need to add types here.
 */

/** A function returning a promise. The work we want to protect. */
export type AsyncTask<T> = () => Promise<T>;

/** A policy wraps an async task with some resilience behavior. */
export interface Policy<T> {
  execute(task: AsyncTask<T>): Promise<T>;
}

/** A function that returns the delay (ms) to wait before retry attempt N. */
export type BackoffStrategy = (attempt: number) => number;

/** A function that takes a base delay and returns a jittered delay. */
export type JitterStrategy = (baseDelay: number) => number;

/** Lifecycle hooks for a single retry attempt. */
export interface RetryAttempt {
  /** 1-indexed: the attempt that just failed is `attempt`, the next one is `attempt + 1`. */
  attempt: number;
  maxAttempts: number;
  error: unknown;
  /** Delay in ms until the next attempt. */
  delay: number;
}

/** Hook fired after a failed attempt, before sleeping for the next one. */
export type OnRetry = (ctx: RetryAttempt) => void;

/** Hook fired once retries are exhausted (or the last attempt fails). */
export type OnGiveUp = (ctx: RetryAttempt) => void;

/** Predicate that decides whether a given error should be retried. */
export type ShouldRetry = (error: unknown, attempt: number) => boolean;

/** Circuit breaker state machine. */
export type CircuitState = 'closed' | 'open' | 'half-open';

/** Snapshot of a circuit's current state. Useful for `/health` endpoints. */
export interface CircuitSnapshot {
  name: string;
  state: CircuitState;
  failures: number;
  successes: number;
  totalRequests: number;
  openedAt?: number;
  nextRetryAt?: number;
}
