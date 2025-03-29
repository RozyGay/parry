/**
 * 02 — Circuit breaker.
 *
 * Wrap an unreliable external call so that when it's failing, we stop
 * hammering it. Health check is also exposed for a /health endpoint.
 *
 * Run with:  npx tsx examples/02-circuit-breaker.ts
 */

import { circuitBreaker, CircuitOpenError } from '../src/index.js';

const payments = circuitBreaker({
  name: 'payments',
  failureThreshold: 0.5,
  volumeThreshold: 5,
  rollingCountTimeout: 10_000,
  resetTimeout: 5_000,
  onStateChange: (next, prev) => {
    console.log(`[payments] circuit ${prev} -> ${next}`);
  },
});

let calls = 0;
async function chargeCard(amount: number): Promise<string> {
  calls += 1;
  // Simulate the upstream being down for the first ~half of calls.
  if (calls <= 6) {
    throw new Error('upstream 503');
  }
  return `charged $${amount}`;
}

async function tryCharge(amount: number) {
  try {
    const result = await payments.execute(() => chargeCard(amount));
    console.log('ok:', result);
  } catch (err) {
    if (err instanceof CircuitOpenError) {
      console.log(`fast-fail: circuit open until ${new Date(err.resetAt).toISOString()}`);
    } else {
      console.log('failed:', err instanceof Error ? err.message : err);
    }
  }
  console.log('snapshot:', payments.snapshot());
}

await tryCharge(10);
await tryCharge(20);
await tryCharge(30);
await tryCharge(40);
await tryCharge(50);
await tryCharge(60);
console.log('--- circuit should be open by now ---');
await tryCharge(70);
await tryCharge(80);
