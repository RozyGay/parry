/**
 * 05 — Bulkhead for fan-out work.
 *
 * Suppose you have a worker that pulls N jobs per tick from a queue
 * and processes them in parallel — but the downstream can only handle
 * K concurrent calls. A bulkhead caps concurrency and (optionally)
 * queues the rest.
 *
 * Run with:  npx tsx examples/05-fan-out-bulkhead.ts
 */

import { bulkhead, BulkheadFullError } from '../src/index.js';

const db = bulkhead({ concurrency: 3, queueSize: 10, name: 'db' });

async function slowQuery(id: number): Promise<string> {
  // Simulate a 200ms query.
  await new Promise((r) => setTimeout(r, 200));
  return `result-${id}`;
}

const ids = Array.from({ length: 12 }, (_, i) => i + 1);

const start = Date.now();
const results = await Promise.allSettled(
  ids.map((id) => db.execute(() => slowQuery(id))),
);

const succeeded = results.filter((r) => r.status === 'fulfilled').length;
const failed = results.filter((r) => r.status === 'rejected');

console.log(`processed ${succeeded}/${ids.length} in ${Date.now() - start}ms`);
for (const r of failed) {
  if (r.reason instanceof BulkheadFullError) {
    console.log(`  ${r.reason.bulkheadName}: rejected (queue full)`);
  } else {
    console.log(`  error:`, r.reason);
  }
}
