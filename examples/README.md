# Examples

All examples are runnable with `npx tsx examples/NN-name.ts` (requires Node 18+).

| # | File                       | What it shows                                  |
| - | -------------------------- | ---------------------------------------------- |
| 1 | `01-basic-retry.ts`        | Retry with exponential backoff + jitter        |
| 2 | `02-circuit-breaker.ts`    | Circuit breaker with snapshot for health checks|
| 3 | `03-pipeline.ts`           | Composing retry + circuit breaker + timeout   |
| 4 | `04-fetch-with-resilience.ts` | Real HTTP fetch with the full stack        |
| 5 | `05-fan-out-bulkhead.ts`   | Bounded concurrency for parallel work          |
