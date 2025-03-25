/**
 * parry — small, zero-dep resilience primitives for TypeScript.
 *
 * Public surface:
 *   - retry, circuitBreaker, timeout, rateLimit, bulkhead, pipeline
 *   - backoff and jitter helpers
 *   - the ParryError hierarchy
 *
 * Everything is a `Policy<T>`. Compose them with `pipeline(...)`.
 */

export { retry } from './retry.js';
export type { RetryOptions } from './retry.js';

export { circuitBreaker } from './circuit-breaker.js';
export type {
  CircuitBreakerOptions,
  CircuitBreakerPolicy,
} from './circuit-breaker.js';

export { timeout } from './timeout.js';
export type { TimeoutOptions } from './timeout.js';

export { rateLimit } from './rate-limit.js';
export type { RateLimitOptions, RateLimitPolicy } from './rate-limit.js';

export { bulkhead } from './bulkhead.js';
export type { BulkheadOptions } from './bulkhead.js';

export { pipeline, compose } from './pipeline.js';

export {
  constantBackoff,
  linearBackoff,
  exponentialBackoff,
  noJitter,
  fullJitter,
  equalJitter,
} from './utils.js';

export {
  ParryError,
  RetryExhaustedError,
  CircuitOpenError,
  TimeoutError,
  BulkheadFullError,
  RateLimitError,
  isParryError,
} from './errors.js';

export type {
  AsyncTask,
  Policy,
  BackoffStrategy,
  JitterStrategy,
  ShouldRetry,
  OnRetry,
  OnGiveUp,
  RetryAttempt,
  CircuitState,
  CircuitSnapshot,
} from './types.js';
