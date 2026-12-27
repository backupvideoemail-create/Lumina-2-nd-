/**
 * Bounded, per-instance fixed-window rate limit store.
 *
 * SCOPE (important): this is PER CLOUD RUN INSTANCE protection only. It is not a global/distributed limiter:
 * N instances allow up to N x the configured limit. A distributed limiter needs shared state (Redis/Firestore),
 * which is intentionally NOT added here (extra cost, needs separate Owner approval).
 *
 * Guarantees added over the previous unbounded map:
 *  - expired windows are swept periodically (deterministic, time-based, O(n) at most once per sweep interval)
 *  - hard cap on the number of tracked keys (oldest-inserted keys are evicted first), so memory stays bounded
 *    even under a flood of unique IP/path combinations.
 */
export interface RateLimitDecision {
  allowed: boolean;
  count: number;
  retryAfterMs: number;
}

export interface RateLimitStoreOptions {
  maxEntries?: number;
  sweepIntervalMs?: number;
  now?: () => number;
}

export const DEFAULT_RATE_LIMIT_MAX_ENTRIES = 20_000;
export const DEFAULT_RATE_LIMIT_SWEEP_MS = 30_000;

export class RateLimitStore {
  private readonly entries = new Map<string, { count: number; resetTime: number }>();
  private readonly maxEntries: number;
  private readonly sweepIntervalMs: number;
  private readonly now: () => number;
  private lastSweep: number;
  public evictions = 0;

  constructor(opts: RateLimitStoreOptions = {}) {
    this.maxEntries = Math.max(1, opts.maxEntries ?? DEFAULT_RATE_LIMIT_MAX_ENTRIES);
    this.sweepIntervalMs = Math.max(1, opts.sweepIntervalMs ?? DEFAULT_RATE_LIMIT_SWEEP_MS);
    this.now = opts.now ?? Date.now;
    this.lastSweep = this.now();
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }

  /** Remove every expired window. Returns number of removed entries. */
  sweep(): number {
    const now = this.now();
    let removed = 0;
    for (const [key, entry] of this.entries) {
      if (now > entry.resetTime) {
        this.entries.delete(key);
        removed++;
      }
    }
    this.lastSweep = now;
    return removed;
  }

  hit(key: string, windowMs: number, maxRequests: number): RateLimitDecision {
    const now = this.now();
    if (now - this.lastSweep >= this.sweepIntervalMs) this.sweep();

    const entry = this.entries.get(key);
    if (!entry || now > entry.resetTime) {
      if (!entry && this.entries.size >= this.maxEntries) {
        // Cap reached: first drop anything expired, then oldest-inserted keys, so the map never exceeds maxEntries.
        this.sweep();
        while (this.entries.size >= this.maxEntries) {
          const oldest = this.entries.keys().next().value as string | undefined;
          if (oldest === undefined) break;
          this.entries.delete(oldest);
          this.evictions++;
        }
      }
      // Re-insert so a renewed window moves to the "newest" end of the eviction order.
      this.entries.delete(key);
      this.entries.set(key, { count: 1, resetTime: now + windowMs });
      return { allowed: true, count: 1, retryAfterMs: 0 };
    }

    if (entry.count >= maxRequests) {
      return { allowed: false, count: entry.count, retryAfterMs: Math.max(0, entry.resetTime - now) };
    }
    entry.count += 1;
    return { allowed: true, count: entry.count, retryAfterMs: 0 };
  }
}
