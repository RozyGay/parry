/**
 * Error hierarchy.
 *
 * Every policy throws a ParryError subclass on its own failure mode,
 * so callers can `instanceof` check or use `isParryError` to branch.
 * The original error is always available on `.cause` (when relevant).
 */

export class ParryError extends Error {
  override readonly cause?: unknown;
  constructor(message: string, options?: { cause?: unknown }) {
    super(message);
    this.name = new.target.name;
    this.cause = options?.cause;
    // Node's `Error` doesn't always preserve `.cause` from options on older
    // versions, so we set it explicitly. Harmless on newer ones.
    if (options?.cause !== undefined && this.cause === undefined) {
      (this as { cause?: unknown }).cause = options.cause;
    }
  }
}

export class RetryExhaustedError extends ParryError {
  readonly attempts: number;
  readonly lastError: unknown;
  constructor(attempts: number, lastError: unknown) {
    super(
      `retry exhausted after ${attempts} attempt${attempts === 1 ? '' : 's'}: ${
        lastError instanceof Error ? lastError.message : String(lastError)
      }`,
      { cause: lastError },
    );
    this.attempts = attempts;
    this.lastError = lastError;
  }
}

export class CircuitOpenError extends ParryError {
  readonly circuitName: string;
  readonly openedAt: number;
  readonly resetAt: number;
  constructor(circuitName: string, openedAt: number, resetAt: number) {
    super(
      `circuit '${circuitName}' is open; will allow trial request at ${new Date(
        resetAt,
      ).toISOString()}`,
    );
    this.circuitName = circuitName;
    this.openedAt = openedAt;
    this.resetAt = resetAt;
  }
}

export class TimeoutError extends ParryError {
  readonly ms: number;
  readonly operation?: string;
  constructor(ms: number, operation?: string) {
    super(
      `operation timed out after ${ms}ms${operation ? ` (${operation})` : ''}`,
    );
    this.ms = ms;
    this.operation = operation;
  }
}

export class BulkheadFullError extends ParryError {
  readonly bulkheadName: string;
  constructor(bulkheadName: string) {
    super(`bulkhead '${bulkheadName}' is at capacity; try again shortly`);
    this.bulkheadName = bulkheadName;
  }
}

export class RateLimitError extends ParryError {
  readonly limitName: string;
  constructor(limitName: string) {
    super(`rate limit '${limitName}' exceeded; waiting for tokens would block`);
    this.limitName = limitName;
  }
}

export function isParryError(err: unknown): err is ParryError {
  return err instanceof ParryError;
}
