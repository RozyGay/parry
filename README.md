# parry

Small resilience primitives for TypeScript. Retry, circuit breaker,
rate limit, timeout, bulkhead — compose them when you need to.

Zero dependencies. Ships ESM and CJS. About 12 KB minified.

> I built this because I kept rebuilding the same handful of utilities
> in different projects, and every existing library either pulled in
> dependencies I didn't need, had a sprawling API, or didn't compose
> well. parry is what I wanted: a few primitives that do their one
> thing well and stack cleanly.

## Install

```bash
npm install parry
```

Requires Node 18+ (for `fetch` and modern timers — the library itself
is environment-agnostic and works in any JS runtime).

## Quick start

The typical use: protect a call to an unreliable external service with
the standard stack — retry on transient failures, fail fast if the
upstream is sick, and bound how long any single attempt can take.

```ts
import {
  pipeline,
  retry,
  circuitBreaker,
  timeout,
  exponentialBackoff,
  fullJitter,
} from 'parry';

const callUpstream = pipeline(
  retry({
    maxAttempts: 4,
    backoff: exponentialBackoff(200, 5_000),
    jitter: fullJitter,
    shouldRetry: (err) => err instanceof Error && !err.message.startsWith('HTTP 4'),
  }),
  circuitBreaker({ name: 'upstream', failureThreshold: 0.5, volumeThreshold: 5 }),
  timeout({ ms: 3_000 }),
);

const data = await callUpstream.execute(() => fetchSomeData());
```

Each policy in the chain wraps the next, so a failure from `timeout`
or `circuitBreaker` is what `retry` sees and decides whether to try
again.

## Policies

| Policy | What it does |
| ------ | ------------ |
| [`retry`](./src/retry.ts)             | Re-invoke on failure, with backoff and jitter. |
| [`circuitBreaker`](./src/circuit-breaker.ts) | Track failure rate over a rolling window; fail fast when sick. |
| [`timeout`](./src/timeout.ts)         | Bound how long a single call can take. |
| [`rateLimit`](./src/rate-limit.ts)    | Token bucket — smooths traffic to a fixed budget. |
| [`bulkhead`](./src/bulkhead.ts)       | Cap concurrent executions; queue the rest. |
| [`pipeline`](./src/pipeline.ts)       | Compose policies. First listed = outermost. |

### Retry

```ts
import { retry, exponentialBackoff, equalJitter } from 'parry';

const policy = retry({
  maxAttempts: 5,
  backoff: exponentialBackoff(100, 30_000), // 100ms, 200, 400, ... capped at 30s
  jitter: equalJitter,                      // spreads out retries
  shouldRetry: (err) => isTransient(err),
  onRetry: ({ attempt, delay, error }) => log.warn(`retry ${attempt} in ${delay}ms`, error),
});
```

`shouldRetry` returning `false` causes the **original** error to be
thrown (not `RetryExhaustedError`) — that's how you tell retry "this
is permanent, stop." All attempts exhausted throws `RetryExhaustedError`
with the last error on `.cause` and `.lastError`.

Backoff strategies and jitter helpers live in the same import; see
[`backoff.ts`](./src/utils.ts) for the math.

### Circuit breaker

```ts
const breaker = circuitBreaker({
  name: 'payments',        // surfaces in errors and snapshots
  failureThreshold: 0.5,   // trip when ≥50% of recent calls fail
  volumeThreshold: 10,     // need at least 10 calls in the window to evaluate
  rollingCountTimeout: 10_000,
  resetTimeout: 30_000,    // stay open for 30s before trying half-open
  onStateChange: (next, prev) => metrics.gauge('circuit', { name, state: next }),
});

await breaker.execute(() => chargeCard());
// Expose this on /health:
app.get('/health', (_req, res) => res.json(breaker.snapshot()));
```

In half-open, exactly one trial request is allowed through. If it
succeeds the circuit closes; if it fails it re-opens. Concurrent
requests during the trial get `CircuitOpenError` immediately.

### Timeout

```ts
timeout({ ms: 5_000, operation: 'fetchUser' });
```

Rejects with `TimeoutError` if the wrapped task doesn't settle in
`ms`. The underlying task is **not** cancelled — it keeps running, its
result is just discarded. If you need cooperative cancellation, pass
an `AbortSignal` through to the underlying call (`fetch(signal)`).

### Rate limit (token bucket)

```ts
const limiter = rateLimit({ capacity: 100, refillRate: 10 }); // 100 burst, then 10/sec

await limiter.execute(() => callExpensiveService());
// (also exposes .availableTokens() for metrics)
```

The bucket starts full and refills continuously. Requests that find
the bucket empty **wait** for a token — they don't fail. If you need
fail-fast semantics, wrap with a short `timeout` and consider
`TimeoutError` a "shedding" signal.

### Bulkhead

```ts
const dbBulkhead = bulkhead({ concurrency: 5, queueSize: 100, name: 'db' });
await dbBulkhead.execute(() => queryDb());
```

Caps concurrent executions at `concurrency`. Excess requests wait in
a FIFO queue up to `queueSize`. When both the slot and the queue are
full, the call is rejected with `BulkheadFullError`.

### Pipeline

```ts
const protectedCall = pipeline(retry, circuitBreaker, timeout);
```

First listed = outermost = runs first. Reads left to right in the
order the request flows through:

```
retry   →   circuitBreaker   →   timeout   →   your call
   ↑               ↑                ↑
retries        counts each        caps each
the whole      attempt as a      individual
subtree        success/fail      attempt
```

## Errors

Every policy throws a `ParryError` subclass so you can branch on type:

```ts
import { CircuitOpenError, TimeoutError, RetryExhaustedError, isParryError } from 'parry';

try {
  await call.execute(work);
} catch (err) {
  if (err instanceof CircuitOpenError) {
    return fallbackResponse();          // upstream is down, degrade gracefully
  } else if (err instanceof TimeoutError) {
    metrics.increment('call.timeout');
    throw err;
  } else if (err instanceof RetryExhaustedError) {
    log.error({ last: err.lastError }, 'retries exhausted');
    throw err;
  } else if (isParryError(err)) {
    throw err;
  } else {
    throw err;
  }
}
```

The full hierarchy: `ParryError` → `RetryExhaustedError`,
`CircuitOpenError`, `TimeoutError`, `BulkheadFullError`, `RateLimitError`.

## Design choices

A few things I thought about and decided. They're not always the
"best" choices, just the ones that fit this library's goals.

- **Composed policies share a function, not a callback chain.** Each
  policy is a value. `pipeline(a, b, c)` returns a new value. You can
  pass it around, store it, build it once and reuse it a million times.

- **Jitter is opt-in.** Plain exponential backoff is dangerous under
  load (thundering herd), so the default is exponential with no
  jitter — but the moment you're in a multi-client system, switch to
  `fullJitter` or `equalJitter`. They're two lines of code away.

- **The half-open state allows exactly one trial.** Some libraries
  allow N. I picked one because it's the simplest correct behavior —
  if the trial succeeds, you have evidence the upstream is back; if
  it fails, you re-open. N concurrent trials don't tell you more than
  one and they risk hammering a recovering upstream.

- **No automatic background refresh, no metrics, no tracing.** Those
  are concerns that vary by deployment. Bring your own: the
  `onStateChange` and `onRequest` hooks are the seams.

- **Aborts are supported, but only on policies that wait.** `retry`
  and `timeout` accept an `AbortSignal`. The others don't sleep so
  there's nothing to abort; if you need to cancel a queued bulkhead
  request, wrap it in a `Promise.race` with an `AbortController`.

## What's not here

Things I considered and skipped:

- **Hedging** (send a duplicate request after a delay, return whichever
  wins). Useful for tail-latency-sensitive systems, but it doubles
  load on the upstream and has subtle semantics. If you need it, send
  a PR.

- **Adaptive concurrency** (e.g., `adaptive_concurrency` from
  Envoy/Vegas). Too much magic for a primitive library.

- **Per-policy metrics.** The hooks are there, but I didn't want to
  pick a metrics backend. Wire up your own.

- **Promise instrumentation / OpenTelemetry.** The library is small
  enough that an OTel integration would be a separate package.

## Compared to

- **`cockatiel`** — similar in spirit, more featureful, larger surface
  (hedging, fallback, declarative policies, breakers-with-fallback).
  If you need that, use it. If you just want the primitives, parry is
  smaller and ships types.
- **`p-retry`**, **`async-retry`** — retry only.
- **`opossum`** — circuit breaker only, Node-flavored.

## Development

```bash
npm install
npm test          # vitest, 44 tests
npm run typecheck # tsc --noEmit
npm run build     # tsup -> dist/ (ESM + CJS + types)
```

Examples in [`examples/`](./examples) — each is runnable with
`npx tsx examples/NN-name.ts`.

## License

MIT
