# Changelog

All notable changes to this project are documented here. The format
follows [Keep a Changelog](https://keepachangelog.com) and the project
adheres to [Semantic Versioning](https://semver.org).

## [0.2.0] - 2025-04-12

### Added
- `pipeline` (and alias `compose`) for ordered policy composition.
- `bulkhead` policy with optional FIFO queue.
- `rateLimit` policy (token bucket) with `availableTokens()` for metrics.
- 5 runnable examples in `examples/`.
- `RateLimitError` for future fail-fast use cases.
- Snapshot on `circuitBreaker` for `/health` endpoints.

### Changed
- `circuitBreaker` rolling window evicts old records on every read, not
  just on insert. This makes `snapshot()` reflect the truth at the
  moment of the call.
- `retry` now throws the original error (not `RetryExhaustedError`)
  when `shouldRetry` returns false. Easier to branch on `err instanceof
  HttpError` etc.

### Fixed
- Bulkhead slot leaked if `acquire()` itself rejected. Slots are only
  counted after a successful acquire.

## [0.1.0] - 2025-03-28

### Added
- `retry` policy with pluggable backoff and jitter.
- `circuitBreaker` policy with closed/open/half-open state machine.
- `timeout` policy with optional external `AbortSignal`.
- `ParryError` hierarchy: `RetryExhaustedError`, `CircuitOpenError`,
  `TimeoutError`, `BulkheadFullError`.
- Backoff helpers: `exponentialBackoff`, `linearBackoff`,
  `constantBackoff`. Jitter helpers: `noJitter`, `fullJitter`,
  `equalJitter`.
- Test suite (44 tests).

[0.2.0]: https://github.com/your-name/parry/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/your-name/parry/releases/tag/v0.1.0
